'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const REQUEST_TIMEOUT_MS = 20_000;

let cachedProxyUrl;

// Node 的内建 fetch 不读系统代理，只有在进程启动时带上 NODE_USE_ENV_PROXY=1 才生效。
// 这里先探测代理（环境变量优先，其次 macOS 系统代理），有空就走子进程转发。
function systemProxyUrl() {
  if (cachedProxyUrl !== undefined) return cachedProxyUrl;
  const env = process.env;
  const candidates = [env.HTTPS_PROXY, env.https_proxy, env.HTTP_PROXY, env.http_proxy, env.ALL_PROXY, env.all_proxy];
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (/^https?:\/\//i.test(value)) {
      cachedProxyUrl = value.replace(/\/+$/, '');
      return cachedProxyUrl;
    }
  }
  if (process.platform === 'darwin') {
    try {
      const text = execFileSync('scutil', ['--proxy'], { encoding: 'utf8', timeout: 3000 });
      const enabled = /(?:HTTPS|HTTP)Enable\s*:\s*1/.test(text);
      const host = (text.match(/HTTPSProxy\s*:\s*(\S+)/) || text.match(/HTTPProxy\s*:\s*(\S+)/) || [])[1];
      const port = (text.match(/HTTPSPort\s*:\s*(\d+)/) || text.match(/HTTPPort\s*:\s*(\d+)/) || [])[1];
      if (enabled && host && port) {
        cachedProxyUrl = `http://${host}:${port}`;
        return cachedProxyUrl;
      }
    } catch {
      // 读不到系统代理就退回直连。
    }
  }
  cachedProxyUrl = '';
  return cachedProxyUrl;
}

const PROXY_FETCH_SCRIPT = `
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', async () => {
  let spec;
  try { spec = JSON.parse(raw); } catch { process.stdout.write(JSON.stringify({ error: '代理请求参数无法解析' })); return; }
  try {
    const response = await fetch(spec.url, { method: spec.method, headers: spec.headers, body: spec.body });
    const text = await response.text();
    process.stdout.write(JSON.stringify({ status: response.status, ok: response.ok, text }));
  } catch (error) {
    process.stdout.write(JSON.stringify({
      error: String((error && error.message) || error),
      code: (error && error.cause && error.cause.code) || '',
    }));
  }
});
`;

function fetchViaProxy(url, options, proxy, timeoutMs) {
  return new Promise((resolve, reject) => {
    const headers = {};
    for (const [key, value] of Object.entries(options.headers || {})) headers[key] = String(value);
    const spec = JSON.stringify({
      url,
      method: options.method || 'GET',
      headers,
      body: options.body == null ? undefined : String(options.body),
    });
    const child = spawn(process.execPath, ['-e', PROXY_FETCH_SCRIPT], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        NODE_USE_ENV_PROXY: '1',
        HTTPS_PROXY: proxy,
        https_proxy: proxy,
        HTTP_PROXY: proxy,
        http_proxy: proxy,
        NO_PROXY: process.env.NO_PROXY || 'localhost,127.0.0.1',
        no_proxy: process.env.no_proxy || 'localhost,127.0.0.1',
      },
    });
    let output = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => finish(error));
    child.on('close', () => {
      let payload;
      try {
        payload = JSON.parse(output);
      } catch {
        finish(new Error('代理请求返回了非 JSON 数据'));
        return;
      }
      if (payload.error) finish(new Error(payload.error));
      else finish(null, payload);
    });
    child.stdin.end(spec);
  });
}

function isoBeijing(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Date(date.getTime() + 8 * 60 * 60 * 1000)
    .toISOString()
    .replace('Z', '+08:00');
}

function round1(value) {
  return Math.round(Number(value) * 10) / 10;
}

function clampPct(value) {
  return Math.min(100, Math.max(0, round1(value)));
}

function safeError(error) {
  return String(error && error.message ? error.message : error || '未知错误')
    .replace(/(authorization\s*[:=]?\s*bearer\s+)[^\s,;]+/gi, '$1[已隐藏]')
    .replace(/(access[_-]?token|refresh[_-]?token|api[_-]?key|password|secret|cookie)\s*[:=]\s*[^\s,;]+/gi, '$1=[已隐藏]')
    .replace(/[A-Za-z0-9_-]{80,}/g, '[凭据已隐藏]')
    .slice(0, 240);
}

async function fetchJson(url, options = {}) {
  const timeoutMs = Number(options.timeoutMs || REQUEST_TIMEOUT_MS);
  const requestOptions = { ...options };
  delete requestOptions.timeoutMs;
  const proxy = systemProxyUrl();
  let status;
  let ok;
  let text;
  if (proxy) {
    const payload = await fetchViaProxy(url, requestOptions, proxy, timeoutMs);
    status = payload.status;
    ok = payload.ok;
    text = payload.text;
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...requestOptions, signal: controller.signal });
      status = response.status;
      ok = response.ok;
      text = await response.text();
    } finally {
      clearTimeout(timer);
    }
  }
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`HTTP ${status} 返回了非 JSON 数据`);
    }
  }
  if (!ok) {
    const message = payload && (
      payload.message
      || payload.error && payload.error.message
      || payload.error && payload.error_description
      || (typeof payload.error === 'string' ? payload.error : null)
    );
    throw new Error(`HTTP ${status}${message ? `：${safeError(message)}` : ''}`);
  }
  return payload;
}

function expandHome(filePath) {
  const value = String(filePath || '').trim();
  if (!value) return '';
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return path.resolve(value);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, filePath);
}

function failedWindows(label, error, fetchedAt = isoBeijing()) {
  return {
    ok: false,
    label,
    windows: [],
    fetchedAt,
    error: safeError(error),
  };
}

function failedBalance(label, error, fetchedAt = isoBeijing()) {
  return {
    ok: false,
    label,
    balance: null,
    currency: 'CNY',
    detail: null,
    fetchedAt,
    error: safeError(error),
  };
}

module.exports = {
  clampPct,
  expandHome,
  failedBalance,
  failedWindows,
  fetchJson,
  isoBeijing,
  readJson,
  round1,
  safeError,
  systemProxyUrl,
  writeAtomic,
};
