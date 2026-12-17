window.DASH_DATA = {
  "updatedAt": "2026-12-17T23:00:02.292+08:00",
  "weather": {
    "ok": true,
    "description": "晴",
    "iconKey": "clear",
    "tempC": -4,
    "feelsLikeC": -9,
    "humidity": 42,
    "windKph": 42,
    "windDir": "北东北风",
    "place": "北京朝阳",
    "observedAt": "2026-12-17T22:57:14.399+08:00",
    "fetchedAt": "2026-12-17T23:00:02.292+08:00",
    "error": null
  },
  "quote": {
    "text": "博观而约取，厚积而薄发。",
    "source": "苏轼"
  },
  "sources": {
    "claude": {
      "ok": false,
      "label": "Claude",
      "windows": [],
      "fetchedAt": "2026-12-17T22:59:16.424+08:00",
      "error": "未启用",
      "disabled": true
    },
    "codex": {
      "ok": true,
      "label": "Codex",
      "windows": [
        {
          "name": "5小时",
          "usedPct": 0,
          "resetAt": "2026-12-18T03:57:22.000+08:00"
        },
        {
          "name": "周",
          "usedPct": 91,
          "resetAt": "2026-12-19T12:57:35.000+08:00"
        }
      ],
      "fetchedAt": "2026-12-17T22:57:14.814+08:00",
      "error": "Codex app-server 查询超时",
      "stale": true,
      "lastAttemptAt": "2026-12-17T22:59:16.426+08:00"
    },
    "kimi": {
      "ok": false,
      "label": "Kimi",
      "windows": [],
      "fetchedAt": "2026-12-17T22:59:16.430+08:00",
      "error": "未启用",
      "disabled": true
    },
    "deepseek": {
      "ok": false,
      "label": "DeepSeek",
      "balance": null,
      "currency": "CNY",
      "detail": null,
      "fetchedAt": "2026-12-17T22:59:16.430+08:00",
      "error": "未启用",
      "disabled": true
    },
    "google": {
      "ok": true,
      "label": "Google",
      "windows": [
        {
          "group": "Gemini Models",
          "name": "周",
          "usedPct": 18.7,
          "resetAt": "2026-12-24T15:10:50.000+08:00"
        },
        {
          "group": "Gemini Models",
          "name": "5小时",
          "usedPct": 73.4,
          "resetAt": "2026-12-18T03:02:47.000+08:00"
        },
        {
          "group": "Claude and GPT models",
          "name": "周",
          "usedPct": 100,
          "resetAt": "2026-12-23T13:39:42.000+08:00"
        },
        {
          "group": "Claude and GPT models",
          "name": "5小时",
          "usedPct": 0,
          "resetAt": null,
          "detailText": "↻ 5小时刷新"
        }
      ],
      "fetchedAt": "2026-12-17T22:57:14.818+08:00",
      "error": "agy usage 失败：Error: timed out waiting for authentication",
      "stale": true,
      "lastAttemptAt": "2026-12-17T22:59:16.431+08:00"
    }
  }
};
