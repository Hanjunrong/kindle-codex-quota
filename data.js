window.DASH_DATA = {
  "updatedAt": "2026-12-03T16:45:13.482+08:00",
  "weather": {
    "ok": true,
    "description": "多云",
    "iconKey": "cloudy",
    "tempC": 6,
    "feelsLikeC": 2,
    "humidity": 26,
    "windKph": 35,
    "windDir": "南风",
    "place": "北京朝阳",
    "observedAt": "2026-12-03T16:12:10.945+08:00",
    "fetchedAt": "2026-12-03T16:45:13.482+08:00",
    "error": null
  },
  "quote": {
    "text": "重要的东西，用眼睛是看不见的。",
    "source": "圣·埃克苏佩里《小王子》"
  },
  "sources": {
    "claude": {
      "ok": false,
      "label": "Claude",
      "windows": [],
      "fetchedAt": "2026-12-03T16:45:11.010+08:00",
      "error": "未启用",
      "disabled": true
    },
    "codex": {
      "ok": true,
      "label": "Codex",
      "windows": [
        {
          "name": "5小时",
          "usedPct": 5,
          "resetAt": "2026-12-03T21:05:03.000+08:00"
        },
        {
          "name": "周",
          "usedPct": 1,
          "resetAt": "2026-12-10T16:05:03.000+08:00"
        }
      ],
      "fetchedAt": "2026-12-03T16:34:11.097+08:00",
      "error": "failed to fetch codex rate limits: error sending request for url (https://chatgpt.com/backend-api/wham/usage)",
      "stale": true,
      "lastAttemptAt": "2026-12-03T16:45:11.011+08:00"
    },
    "kimi": {
      "ok": false,
      "label": "Kimi",
      "windows": [],
      "fetchedAt": "2026-12-03T16:45:11.015+08:00",
      "error": "未启用",
      "disabled": true
    },
    "deepseek": {
      "ok": false,
      "label": "DeepSeek",
      "balance": null,
      "currency": "CNY",
      "detail": null,
      "fetchedAt": "2026-12-03T16:45:11.015+08:00",
      "error": "未启用",
      "disabled": true
    }
  }
};
