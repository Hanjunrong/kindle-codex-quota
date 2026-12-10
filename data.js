window.DASH_DATA = {
  "updatedAt": "2026-12-10T20:22:39.339+08:00",
  "weather": {
    "ok": true,
    "description": "阴",
    "iconKey": "cloudy",
    "tempC": 4,
    "feelsLikeC": 2,
    "humidity": 77,
    "windKph": 5,
    "windDir": "西南风",
    "place": "北京朝阳",
    "observedAt": "2026-12-05T10:06:09.918+08:00",
    "fetchedAt": "2026-12-10T20:22:39.339+08:00",
    "error": null
  },
  "quote": {
    "text": "锲而不舍，金石可镂。",
    "source": "荀子《劝学》"
  },
  "sources": {
    "claude": {
      "ok": false,
      "label": "Claude",
      "windows": [],
      "fetchedAt": "2026-12-10T20:22:34.148+08:00",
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
          "resetAt": "2026-12-11T01:11:35.000+08:00"
        },
        {
          "name": "周",
          "usedPct": 100,
          "resetAt": "2026-12-13T23:56:52.000+08:00"
        }
      ],
      "fetchedAt": "2026-12-10T20:11:34.181+08:00",
      "error": "failed to fetch codex rate limits: error sending request for url (https://chatgpt.com/backend-api/wham/usage)",
      "stale": true,
      "lastAttemptAt": "2026-12-10T20:22:34.149+08:00"
    },
    "kimi": {
      "ok": false,
      "label": "Kimi",
      "windows": [],
      "fetchedAt": "2026-12-10T20:22:34.154+08:00",
      "error": "未启用",
      "disabled": true
    },
    "deepseek": {
      "ok": false,
      "label": "DeepSeek",
      "balance": null,
      "currency": "CNY",
      "detail": null,
      "fetchedAt": "2026-12-10T20:22:34.154+08:00",
      "error": "未启用",
      "disabled": true
    }
  }
};
