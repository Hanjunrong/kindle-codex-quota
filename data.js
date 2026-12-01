window.DASH_DATA = {
  "updatedAt": "2026-12-01T21:18:10.947+08:00",
  "weather": {
    "ok": true,
    "description": "多云",
    "iconKey": "cloudy",
    "tempC": 4,
    "feelsLikeC": 1,
    "humidity": 36,
    "windKph": 12,
    "windDir": "东南风",
    "place": "北京朝阳",
    "observedAt": "2026-12-01T21:18:07.258+08:00",
    "fetchedAt": "2026-12-01T21:18:10.948+08:00",
    "error": null
  },
  "quote": {
    "text": "把今天做到最好，明天自会更好。",
    "source": "佚名"
  },
  "sources": {
    "claude": {
      "ok": false,
      "label": "Claude",
      "windows": [],
      "fetchedAt": "2026-12-01T21:18:10.284+08:00",
      "error": "未启用",
      "disabled": true
    },
    "codex": {
      "ok": true,
      "label": "Codex",
      "windows": [
        {
          "name": "5小时",
          "usedPct": 24,
          "resetAt": "2026-12-01T23:20:42.000+08:00"
        },
        {
          "name": "周",
          "usedPct": 4,
          "resetAt": "2026-12-08T18:20:42.000+08:00"
        }
      ],
      "fetchedAt": "2026-12-01T19:18:07.541+08:00",
      "error": "failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; content-type=text/plain; body={\n  \"error\": {\n    \"message\": \"Encountered invalidated oauth token for user, failing request\",\n    \"ty",
      "stale": true,
      "lastAttemptAt": "2026-12-01T21:18:10.285+08:00"
    },
    "kimi": {
      "ok": false,
      "label": "Kimi",
      "windows": [],
      "fetchedAt": "2026-12-01T21:18:10.290+08:00",
      "error": "未启用",
      "disabled": true
    },
    "deepseek": {
      "ok": false,
      "label": "DeepSeek",
      "balance": null,
      "currency": "CNY",
      "detail": null,
      "fetchedAt": "2026-12-01T21:18:10.290+08:00",
      "error": "未启用",
      "disabled": true
    }
  }
};
