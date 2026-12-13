'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  clampPct,
  expandHome,
  failedWindows,
  fetchJson,
  isoBeijing,
  readJson,
  safeError,
} = require('../lib/common.cjs');

const CODE_ASSIST_BASE_URL = 'https://cloudcode-pa.googleapis.com/v1internal';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

// Antigravity 的 OAuth client 从环境变量读取，避免把凭据写入源码。
const ANTIGRAVITY_CLIENT_ID = process.env.ANTIGRAVITY_OAUTH_CLIENT_ID || '';
const ANTIGRAVITY_CLIENT_SECRET = process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET || '';
const ANTIGRAVITY_USER_AGENT = 'antigravity/1.24.0 darwin/arm64';

function modelWindowName(model) {
  const name = String(model || '').trim();
  if (!name) return '额度';
  return name
    .replace(/^gemini[-_]/i, '')
    .replace(/[-_]/g, ' ')
    .toUpperCase();
}

function antigravityWindowName(windowId, displayName) {
  const id = String(windowId || '').trim().toLowerCase();
  const label = String(displayName || '');
  if (id === 'weekly' || /weekly/i.test(label)) return '周';
  if (id === '5h' || /five[\s-]*hour|5[\s-]*hour/i.test(label)) return '5小时';
  if (id === 'daily' || /daily/i.test(label)) return '天';
  const fallback = label.replace(/\s*limit remaining\s*$/i, '').trim();
  return fallback ? fallback.toUpperCase() : '额度';
}

function groupDisplayName(group) {
  if (!group || typeof group !== 'object') return '';
  return String(group.name || group.displayName || group.groupName || group.id || '').trim();
}

function remainingFraction(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  const raw = bucket.remaining_fraction ?? bucket.remainingFraction;
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

function resetAt(value) {
  if (value === null || value === undefined || value === '') return null;
  return isoBeijing(value);
}

function bucketResetAt(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  return resetAt(bucket.reset_time ?? bucket.resetTime);
}

function bucketIdentity(bucket) {
  if (!bucket || typeof bucket !== 'object') return [];
  return ['id', 'bucketId', 'bucket_id', 'modelId', 'model_id']
    .map((key) => bucket[key])
    .filter((value) => value !== null && value !== undefined && String(value).trim())
    .map((value) => String(value).trim().toLowerCase());
}

function groupIdentity(group) {
  if (!group || typeof group !== 'object') return [];
  return ['id', 'name', 'displayName', 'groupName']
    .map((key) => group[key])
    .filter((value) => value !== null && value !== undefined && String(value).trim())
    .map((value) => String(value).trim().toLowerCase());
}

function quotaBucketBelongsToGroup(bucket, group) {
  if (!bucket || typeof bucket !== 'object' || !group || typeof group !== 'object') return false;
  const groupNames = groupIdentity(group);
  const explicitNames = ['group', 'groupName', 'group_name', 'displayName']
    .map((key) => bucket[key])
    .filter((value) => value !== null && value !== undefined && String(value).trim())
    .map((value) => String(value).trim().toLowerCase());
  if (explicitNames.some((name) => groupNames.includes(name))) return true;

  // The API often identifies a quota bucket only by model ID. Use a narrow
  // family token match so a Gemini reset cannot be attached to Claude/GPT.
  const groupText = groupNames.join(' ');
  const bucketText = bucketIdentity(bucket).join(' ');
  const familyTokens = ['gemini', 'claude', 'gpt', 'imagen', 'veo'];
  return familyTokens.some((token) => groupText.includes(token) && bucketText.includes(token));
}

function hasExplicitGroup(bucket) {
  return ['group', 'groupName', 'group_name', 'displayName']
    .some((key) => bucket && bucket[key] !== null && bucket[key] !== undefined && String(bucket[key]).trim());
}

function quotaResetFor(group, summaryBucket, kind, quotaBuckets) {
  const direct = bucketResetAt(summaryBucket);
  if (direct) return direct;
  const summaryIds = bucketIdentity(summaryBucket);
  const matching = quotaBuckets.filter((bucket) => {
    if (!bucket) return false;
    const quotaKind = agyBucketKind(bucket);
    if (quotaKind && quotaKind !== kind) return false;
    // retrieveUserQuota commonly omits the window and exposes only model ID.
    // Such buckets can safely provide the 5-hour reset, while weekly reset
    // must remain unknown unless the upstream bucket labels it explicitly.
    if (!quotaKind && kind !== 'fiveHour') return false;
    const quotaIds = bucketIdentity(bucket);
    const sameBucket = summaryIds.length > 0 && summaryIds.some((id) => quotaIds.includes(id));
    if (hasExplicitGroup(bucket) && !quotaBucketBelongsToGroup(bucket, group)) return false;
    return sameBucket || quotaBucketBelongsToGroup(bucket, group);
  });
  const resets = matching.map(bucketResetAt).filter(Boolean);
  if (!resets.length) return null;
  return resets.sort()[0];
}

function windowsFromQuotaSummary(summary, quota) {
  const groups = summary && Array.isArray(summary.groups) ? summary.groups : [];
  const quotaBuckets = quota && Array.isArray(quota.buckets) ? quota.buckets : [];
  const windows = [];
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const groupName = groupDisplayName(group);
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    for (const bucket of buckets) {
      const fraction = remainingFraction(bucket);
      if (fraction === null) continue;
      const name = antigravityWindowName(
        bucket.window,
        bucket.displayName || bucket.name,
      );
      const kind = name === '周' ? 'weekly' : name === '5小时' ? 'fiveHour' : null;
      const window = {
        group: groupName,
        name,
        usedPct: clampPct((1 - fraction) * 100),
        resetAt: kind ? quotaResetFor(group, bucket, kind, quotaBuckets) : bucketResetAt(bucket),
      };
      // 汇总接口不返回周窗口的重置时间，直接说明，避免卡片显示“无重置时间”。
      if (name === '周' && !window.resetAt) window.detailText = '↻ 每周重置';
      windows.push(window);
    }
  }
  return windows;
}

function isExecutableFile(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findExecutable(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const full = path.join(dir, name);
    if (isExecutableFile(full)) return full;
  }
  return null;
}

function resolveAgyPath(config = {}) {
  const configured = String(config.agyPath || process.env.AGY_BIN || '').trim();
  if (configured) {
    const resolved = expandHome(configured);
    return isExecutableFile(resolved) ? resolved : null;
  }
  const candidates = [
    expandHome('~/.local/bin/agy'),
    findExecutable('agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ];
  for (const candidate of candidates) {
    if (candidate && isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function agyBucketKind(bucket) {
  const window = String((bucket && bucket.window) || '').toLowerCase();
  const label = String((bucket && (bucket.name || bucket.displayName)) || '');
  const text = `${window} ${label}`;
  if (/five[\s-]*hour|5[\s-]*h(?:our)?\b/i.test(text)) return 'fiveHour';
  if (/weekly|per[\s-]*week|7[\s-]*day/i.test(text)) return 'weekly';
  return null;
}

function windowsFromAgyUsage(payload) {
  const data = payload && payload.command && payload.command.data;
  const groups = (data && Array.isArray(data.groups) ? data.groups : null)
    || (payload && Array.isArray(payload.groups) ? payload.groups : []);
  const candidates = [];
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const groupName = groupDisplayName(group);
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    for (const bucket of buckets) {
      const kind = agyBucketKind(bucket);
      if (!kind) continue;
      const fraction = remainingFraction(bucket);
      if (fraction === null) continue;
      candidates.push({
        kind,
        group: groupName,
        fraction: Math.min(1, Math.max(0, fraction)),
        resetAt: bucketResetAt(bucket),
      });
    }
  }
  const windows = [];
  for (const item of candidates) {
    const name = item.kind === 'weekly' ? '周' : '5小时';
    const window = {
      group: item.group,
      name,
      usedPct: clampPct((1 - item.fraction) * 100),
      resetAt: item.resetAt,
    };
    if (!item.resetAt) window.detailText = item.kind === 'weekly' ? '↻ 每周重置' : '↻ 5小时刷新';
    windows.push(window);
  }
  if (!windows.length) {
    throw new Error('agy usage 输出里没有可识别的额度档位');
  }
  return windows;
}

function readAgyUsage(config = {}) {
  const agyPath = resolveAgyPath(config);
  if (!agyPath) {
    throw new Error('没有找到 agy（Antigravity CLI），可在 google.agyPath 指定路径');
  }
  const timeout = Number(config.agyTimeoutMs) || Math.max(Number(config.timeoutMs) || 0, 45_000);
  const result = spawnSync(agyPath, ['usage', '--json'], {
    encoding: 'utf8',
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
    windowsHide: true,
  });
  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') {
      throw new Error(`agy usage 查询超时（${timeout}ms）`);
    }
    throw new Error(`无法运行 agy：${safeError(result.error)}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || '').trim().split('\n')[0] || `退出码 ${result.status}`;
    throw new Error(`agy usage 失败：${safeError(detail)}`);
  }
  let payload;
  try {
    payload = JSON.parse(result.stdout || '');
  } catch {
    throw new Error('无法解析 agy usage 输出（非合法 JSON）');
  }
  if (payload && payload.status && String(payload.status).toUpperCase() !== 'SUCCESS') {
    const detail = payload.error || payload.message || `状态 ${payload.status}`;
    throw new Error(`agy usage 返回失败：${safeError(detail)}`);
  }
  return payload;
}

function collectViaAgy(config, fetchedAt) {
  const payload = readAgyUsage(config);
  return {
    ok: true,
    label: 'Google',
    windows: windowsFromAgyUsage(payload),
    fetchedAt,
    error: null,
  };
}

async function refreshAccessToken(creds, timeoutMs) {
  const refreshToken = creds && creds.refresh_token;
  if (!refreshToken) throw new Error('Google 凭据中没有 refresh_token');
  const clientId = creds.client_id || process.env.GEMINI_OAUTH_CLIENT_ID;
  const clientSecret = creds.client_secret || process.env.GEMINI_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('缺少 OAuth client_id/client_secret，无法刷新 Google 令牌（请先运行一次 gemini）');
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  }).toString();
  const payload = await fetchJson(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    timeoutMs,
  });
  if (!payload || !payload.access_token) {
    throw new Error('Google 刷新令牌响应缺少 access_token');
  }
  creds.access_token = payload.access_token;
  if (payload.expires_in) {
    creds.expiry_date = Date.now() + Number(payload.expires_in) * 1000;
  }
  if (payload.refresh_token) creds.refresh_token = payload.refresh_token;
  return creds;
}

async function getAccessToken(creds, timeoutMs, forceRefresh) {
  const expiry = Number(creds.expiry_date || 0);
  const expired = expiry > 0 && Date.now() >= expiry - 60_000;
  if (forceRefresh || !creds.access_token || expired) {
    await refreshAccessToken(creds, timeoutMs);
  }
  return creds.access_token;
}

function codeAssistPost(method, body, token, timeoutMs, headers = {}) {
  return fetchJson(`${CODE_ASSIST_BASE_URL}:${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'kindle-ai-quota-dashboard/0.1',
      ...headers,
    },
    body: JSON.stringify(body || {}),
    timeoutMs,
  });
}

// Antigravity 把令牌放在 macOS 钥匙串里：service=gemini，account=antigravity，
// 值形如 go-keyring-base64:<base64(JSON)>，JSON 内是 { token: { access_token, refresh_token, expiry }, ... }。
function readAntigravityCredentials(config = {}) {
  if (process.platform !== 'darwin') {
    throw new Error('Antigravity 凭据只支持 macOS 钥匙串');
  }
  const service = String(config.keychainService || 'gemini');
  const account = String(config.keychainAccount || 'antigravity');
  let raw;
  try {
    raw = execFileSync(
      'security',
      ['find-generic-password', '-s', service, '-a', account, '-w'],
      { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  } catch {
    throw new Error('没有找到 Antigravity 登录态（钥匙串 gemini/antigravity）');
  }
  const prefix = 'go-keyring-base64:';
  const encoded = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('Antigravity 凭据格式无法解析');
    }
  }
  const token = (parsed && parsed.token) || {};
  if (!token.refresh_token && !token.access_token) {
    throw new Error('Antigravity 凭据里没有可用令牌');
  }
  return {
    credentials: {
      access_token: token.access_token || '',
      refresh_token: token.refresh_token || '',
      expiry_date: Date.parse(token.expiry || '') || 0,
      client_id: ANTIGRAVITY_CLIENT_ID,
      client_secret: ANTIGRAVITY_CLIENT_SECRET,
    },
    email: (parsed && parsed.id_token_email) || null,
  };
}

async function collectAntigravity(credentials, config, timeoutMs, fetchedAt) {
  const creds = { ...credentials };
  const headers = { 'User-Agent': ANTIGRAVITY_USER_AGENT };
  let token = await getAccessToken(creds, timeoutMs, false);
  let summary;
  try {
    summary = await codeAssistPost('retrieveUserQuotaSummary', {}, token, timeoutMs, headers);
  } catch (error) {
    // 令牌可能被服务端拒绝，强制刷新一次后重试。
    token = await getAccessToken(creds, timeoutMs, true);
    summary = await codeAssistPost('retrieveUserQuotaSummary', {}, token, timeoutMs, headers);
  }
  let quota = null;
  try {
    quota = await codeAssistPost('retrieveUserQuota', {}, token, timeoutMs, headers);
  } catch {
    // 额度汇总已经够用，取不到重置时间不影响展示。
  }
  const windows = windowsFromQuotaSummary(summary, quota);
  if (!windows.length) throw new Error('Antigravity 额度响应中没有可识别的窗口');
  return { ok: true, label: 'Google', windows, fetchedAt, error: null };
}

async function collectGeminiCli(config, timeoutMs, fetchedAt) {
  const credentialsPath = expandHome(config.credentialsFile || '~/.gemini/oauth_creds.json');
  if (!fs.existsSync(credentialsPath)) {
    throw new Error(`没有找到 Google 凭据：${credentialsPath}（可先运行一次 gemini 登录）`);
  }
  const creds = readJson(credentialsPath) || {};
  const projectId = String(config.projectId || process.env.GOOGLE_CLOUD_PROJECT || '').trim();
  const metadata = {
    ideType: 'IDE_UNSPECIFIED',
    platform: 'PLATFORM_UNSPECIFIED',
    pluginType: 'GEMINI',
  };
  if (projectId) metadata.duetProject = projectId;

  let token = await getAccessToken(creds, timeoutMs, false);
  let loadRes;
  try {
    loadRes = await codeAssistPost(
      'loadCodeAssist',
      { cloudaicompanionProject: projectId || undefined, metadata },
      token,
      timeoutMs,
    );
  } catch (error) {
    token = await getAccessToken(creds, timeoutMs, true);
    loadRes = await codeAssistPost(
      'loadCodeAssist',
      { cloudaicompanionProject: projectId || undefined, metadata },
      token,
      timeoutMs,
    );
  }

  const resolvedProject = (loadRes && loadRes.cloudaicompanionProject) || projectId;
  if (!resolvedProject) {
    throw new Error('没有可用的 Code Assist 项目 ID（可在配置里设置 projectId 或环境变量 GOOGLE_CLOUD_PROJECT）');
  }

  const quotaRes = await codeAssistPost('retrieveUserQuota', { project: resolvedProject }, token, timeoutMs);
  const buckets = Array.isArray(quotaRes && quotaRes.buckets) ? quotaRes.buckets : [];
  const windows = [];
  for (const bucket of buckets) {
    if (!bucket || typeof bucket !== 'object') continue;
    const fraction = Number(bucket.remainingFraction);
    if (!Number.isFinite(fraction)) continue;
    windows.push({
      name: modelWindowName(bucket.modelId),
      usedPct: clampPct((1 - fraction) * 100),
      resetAt: bucket.resetTime ? isoBeijing(bucket.resetTime) : null,
    });
  }
  if (!windows.length) throw new Error('Google 额度响应中没有可识别的窗口');
  windows.sort((a, b) => b.usedPct - a.usedPct);
  return { ok: true, label: 'Google', windows, fetchedAt, error: null };
}

async function collectGoogle(config = {}) {
  const fetchedAt = isoBeijing();
  if (!config.enabled) {
    return { ...failedWindows('Google', '未启用', fetchedAt), disabled: true };
  }
  if (config.experimental !== true || config.allowLocalCredentialRead !== true) {
    return failedWindows('Google', '必须显式开启 experimental 和 allowLocalCredentialRead', fetchedAt);
  }
  const timeoutMs = Number(config.timeoutMs || 20_000);
  const mode = String(config.mode || 'auto').trim().toLowerCase();
  const attempts = [];
  if (mode === 'agy' || mode === 'auto') {
    attempts.push(() => collectViaAgy(config, fetchedAt));
  }
  if (mode === 'antigravity' || mode === 'auto') {
    attempts.push(async () => {
      const { credentials } = readAntigravityCredentials(config);
      return collectAntigravity(credentials, config, timeoutMs, fetchedAt);
    });
  }
  if (mode === 'gemini-cli' || mode === 'auto') {
    attempts.push(() => collectGeminiCli(config, timeoutMs, fetchedAt));
  }
  if (!attempts.length) {
    return failedWindows('Google', `未知的 Google mode：${mode}`, fetchedAt);
  }
  let firstError = null;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (error) {
      if (!firstError) firstError = error;
    }
  }
  return failedWindows('Google', firstError, fetchedAt);
}

module.exports = {
  agyBucketKind,
  antigravityWindowName,
  collectGoogle,
  modelWindowName,
  readAntigravityCredentials,
  windowsFromAgyUsage,
  windowsFromQuotaSummary,
};
