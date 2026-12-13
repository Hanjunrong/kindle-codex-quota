'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const {
  demoSnapshot,
  preserveLastKnownGood,
  validateSnapshot,
  writeSnapshot,
} = require('../src/collect.cjs');
const { safeError } = require('../src/lib/common.cjs');
const { ROOT, validateConfig } = require('../src/lib/config.cjs');
const {
  agyBucketKind,
  antigravityWindowName,
  collectGoogle,
  modelWindowName,
  windowsFromAgyUsage,
  windowsFromQuotaSummary,
} = require('../src/collectors/google.cjs');

test('demo snapshot passes the public schema', () => {
  const snapshot = demoSnapshot();
  assert.doesNotThrow(() => validateSnapshot(snapshot));
  assert.equal(snapshot.weather.place, '示例城市');
  assert.equal(snapshot.sources.deepseek.balance, 12.34);
});

test('last known good data is preserved only for enabled failing providers', () => {
  const previous = demoSnapshot();
  const next = demoSnapshot();
  next.sources.claude = {
    ok: false,
    label: 'Claude',
    windows: [],
    fetchedAt: next.updatedAt,
    error: '临时失败',
  };
  next.sources.kimi = {
    ok: false,
    label: 'Kimi',
    windows: [],
    fetchedAt: next.updatedAt,
    error: '未启用',
    disabled: true,
  };
  preserveLastKnownGood(next, previous);
  assert.equal(next.sources.claude.ok, true);
  assert.equal(next.sources.claude.stale, true);
  assert.equal(next.sources.claude.error, '临时失败');
  assert.equal(next.sources.kimi.ok, false);
  assert.equal(next.sources.kimi.disabled, true);
});

test('safeError removes obvious credential material', () => {
  const secret = 'A'.repeat(90);
  const output = safeError(`authorization: bearer ${secret}`);
  assert.doesNotMatch(output, new RegExp(secret));
  assert.match(output, /已隐藏/);
});

test('config rejects inline secrets but accepts environment variable names', () => {
  assert.doesNotThrow(() => validateConfig({
    providers: { deepseek: { apiKeyEnv: 'DEEPSEEK_API_KEY' } },
  }));
  assert.throws(() => validateConfig({
    providers: { demo: { token: 'this-should-never-be-here' } },
  }), /不允许保存密钥值/);
});

test('snapshot writer emits JSON and old-browser JavaScript', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kindle-quota-test-'));
  try {
    writeSnapshot(demoSnapshot(), dir, false);
    const json = JSON.parse(fs.readFileSync(path.join(dir, 'data.json'), 'utf8'));
    const javascript = fs.readFileSync(path.join(dir, 'data.js'), 'utf8');
    assert.equal(json.sources.codex.ok, true);
    assert.match(javascript, /^window\.DASH_DATA = /);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('browser runtime is valid JavaScript', () => {
  const result = spawnSync(process.execPath, ['--check', path.join(ROOT, 'web', 'app.js')], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});

test('google collector is disabled unless explicitly enabled', async () => {
  const result = await collectGoogle({});
  assert.equal(result.ok, false);
  assert.equal(result.disabled, true);
  assert.equal(result.label, 'Google');
});

test('google model names are humanized for the dashboard', () => {
  assert.equal(modelWindowName('gemini-2.5-pro'), '2.5 PRO');
  assert.equal(modelWindowName('gemini-2.5-flash'), '2.5 FLASH');
  assert.equal(modelWindowName(''), '额度');
});

test('antigravity quota summary preserves each model group and maps windows', () => {
  assert.equal(antigravityWindowName('weekly', 'Weekly Limit Remaining'), '周');
  assert.equal(antigravityWindowName('5h', 'Five Hour Limit Remaining'), '5小时');
  assert.equal(antigravityWindowName('', 'Daily Limit Remaining'), '天');
  const windows = windowsFromQuotaSummary({
    groups: [{
      displayName: 'Claude and GPT models',
      buckets: [
        { bucketId: '3p-weekly', window: 'weekly', displayName: 'Weekly Limit Remaining', remainingFraction: 0.25 },
        {
          bucketId: '3p-5h',
          window: '5h',
          displayName: 'Five Hour Limit Remaining',
          remainingFraction: 0.9,
          resetTime: '2026-12-11T05:00:00Z',
        },
      ],
    }],
  }, {
    buckets: [{ modelId: 'gemini-3-flash', remainingFraction: 1, resetTime: '2026-12-11T05:00:00Z' }],
  });
  assert.equal(windows.length, 2);
  assert.equal(windows[0].group, 'Claude and GPT models');
  assert.equal(windows[0].name, '周');
  assert.equal(windows[0].usedPct, 75);
  assert.equal(windows[0].detailText, '↻ 每周重置');
  assert.equal(windows[0].resetAt, null);
  assert.equal(windows[1].group, 'Claude and GPT models');
  assert.equal(windows[1].name, '5小时');
  assert.equal(windows[1].usedPct, 10);
  assert.equal(windows[1].resetAt, '2026-12-11T13:00:00.000+08:00');
  assert.doesNotThrow(() => validateSnapshot({
    ...demoSnapshot(),
    sources: { ...demoSnapshot().sources, google: { ok: true, label: 'Google', windows, fetchedAt: new Date().toISOString(), error: null } },
  }));
});

test('antigravity quota summary does not cross-associate quota resets between groups', () => {
  const windows = windowsFromQuotaSummary({
    groups: [
      { displayName: 'Gemini models', buckets: [{ window: '5h', remainingFraction: 0.5 }] },
      { displayName: 'Claude and GPT models', buckets: [{ window: '5h', remainingFraction: 0.5 }] },
    ],
  }, {
    buckets: [
      { modelId: 'gemini-3-flash', resetTime: '2026-12-11T05:00:00Z' },
      { modelId: 'claude-sonnet', resetTime: '2026-12-11T06:00:00Z' },
    ],
  });
  assert.deepEqual(windows.map((window) => [window.group, window.name]), [
    ['Gemini models', '5小时'],
    ['Claude and GPT models', '5小时'],
  ]);
  assert.equal(windows[0].resetAt, '2026-12-11T13:00:00.000+08:00');
  assert.equal(windows[1].resetAt, '2026-12-11T14:00:00.000+08:00');
});

test('antigravity quota summary keeps supported nonstandard windows without borrowed resets', () => {
  const windows = windowsFromQuotaSummary({
    groups: [{
      name: 'Gemini models',
      buckets: [{
        window: 'daily',
        displayName: 'Daily Limit Remaining',
        remainingFraction: 0.5,
      }],
    }],
  }, {
    buckets: [{ modelId: 'gemini-3-flash', resetTime: '2026-12-11T05:00:00Z' }],
  });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].name, '天');
  assert.equal(windows[0].group, 'Gemini models');
  assert.equal(windows[0].usedPct, 50);
  assert.equal(windows[0].resetAt, null);
});

test('agy usage json preserves every model group, including zero-use buckets', () => {
  assert.equal(agyBucketKind({ window: 'weekly', name: 'Weekly Limit Remaining' }), 'weekly');
  assert.equal(agyBucketKind({ window: '5h', name: 'Five Hour Limit Remaining' }), 'fiveHour');
  assert.equal(agyBucketKind({ window: '', name: 'Daily Limit Remaining' }), null);

  const windows = windowsFromAgyUsage({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Claude and GPT models',
            buckets: [
              { window: 'weekly', remaining_fraction: 1 },
              { window: '5h', remaining_fraction: 1 },
            ],
          },
          {
            name: 'Gemini Models',
            buckets: [
              { window: 'weekly', remaining_fraction: 0.747, reset_time: '2026-12-17T07:10:50Z' },
              { window: '5h', remaining_fraction: 1, reset_time: '2026-12-10T21:34:01Z' },
            ],
          },
        ],
      },
    },
  });

  assert.equal(windows.length, 4);
  assert.deepEqual(windows.map((window) => [window.group, window.name]), [
    ['Claude and GPT models', '周'],
    ['Claude and GPT models', '5小时'],
    ['Gemini Models', '周'],
    ['Gemini Models', '5小时'],
  ]);
  assert.equal(windows[0].name, '周');
  assert.equal(windows[0].usedPct, 0);
  assert.equal(windows[0].resetAt, null);
  assert.equal(windows[1].usedPct, 0);
  assert.equal(windows[1].resetAt, null);
  assert.equal(windows[2].usedPct, 25.3);
  assert.equal(windows[2].group, 'Gemini Models');
  assert.equal(windows[2].resetAt, '2026-12-17T15:10:50.000+08:00');
  assert.equal(windows[3].name, '5小时');
  assert.equal(windows[3].usedPct, 0);
  assert.equal(windows[3].group, 'Gemini Models');
  assert.equal(windows[3].resetAt, '2026-12-11T05:34:01.000+08:00');
  assert.doesNotThrow(() => validateSnapshot({
    ...demoSnapshot(),
    sources: { ...demoSnapshot().sources, google: { ok: true, label: 'Google', windows, fetchedAt: new Date().toISOString(), error: null } },
  }));
});

test('quota parsers skip missing or nonnumeric fractions without fabricating usage', () => {
  const agyWindows = windowsFromAgyUsage({
    groups: [{
      name: 'Gemini Models',
      buckets: [
        { window: 'weekly', remaining_fraction: 0 },
        { window: '5h', remainingFraction: 1 },
        { window: 'weekly', remainingFraction: 'not-a-number' },
        { window: '5h' },
        { window: 'weekly', remainingFraction: false },
        { window: '5h', remainingFraction: [] },
      ],
    }],
  });
  assert.deepEqual(agyWindows.map((window) => window.usedPct), [100, 0]);
  assert.deepEqual(agyWindows.map((window) => window.group), ['Gemini Models', 'Gemini Models']);

  const summaryWindows = windowsFromQuotaSummary({
    groups: [{
      name: 'Gemini Models',
      buckets: [
        { window: 'weekly', remainingFraction: 0 },
        { window: '5h', remaining_fraction: 1 },
        { window: 'weekly', remainingFraction: null },
      ],
    }],
  }, null);
  assert.deepEqual(summaryWindows.map((window) => window.usedPct), [100, 0]);
});

test('google collector in agy mode reports missing explicit agyPath cleanly', async () => {
  const result = await collectGoogle({
    enabled: true,
    experimental: true,
    allowLocalCredentialRead: true,
    mode: 'agy',
    agyPath: '/nonexistent/path/to/agy',
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /没有找到 agy/);
});
