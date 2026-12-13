(function (win, doc) {
  'use strict';

  var settings = {
    fallbackData: 'data.js',
    pollEvery: 3 * 60 * 1000,
    pollOffset: 5000,
    quietStart: 3,
    quietEnd: 8,
    probeTimeout: 4500,
    dataTimeout: 75000
  };

  function readCookie(name) {
    var value = '';
    var pairs;
    var index;
    try {
      pairs = String(doc.cookie || '').split(';');
      for (index = 0; index < pairs.length; index += 1) {
        var pair = pairs[index].split('=');
        if (pair[0] && String(pair[0]).replace(/^\s+|\s+$/g, '') === name) {
          value = decodeURIComponent(pair[1] || '');
        }
      }
    } catch (error) { /* ignore */ }
    return value;
  }

  function writeCookie(name, value) {
    try {
      doc.cookie = name + '=' + encodeURIComponent(value) + ';path=/;max-age=31536000';
    } catch (error) { /* ignore */ }
  }

  var candidates = (win.DASH_LIVE_ENDPOINTS || []).slice();
  if (!candidates.length && win.DASH_LIVE_ENDPOINT) candidates.push(win.DASH_LIVE_ENDPOINT);
  var savedIndex = parseInt(readCookie('dash_idx'), 10);
  if (isNaN(savedIndex) || savedIndex < 0 || savedIndex >= candidates.length) savedIndex = -1;
  var state = {
    savedIndex: savedIndex,
    latest: null,
    renderedAt: '',
    refreshing: false
  };
  var weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  var ui = {
    find: function (id) { return doc.getElementById(id); },
    text: function (id, value) {
      var node = ui.find(id);
      var next = String(value);
      if (node && node.textContent !== next) node.textContent = next;
    },
    nodeText: function (node, value) {
      var next = String(value);
      if (node && node.textContent !== next) node.textContent = next;
    },
    style: function (node, name, value) {
      if (node && node.style[name] !== value) node.style[name] = value;
    },
    className: function (node, value) {
      if (node && node.className !== value) node.className = value;
    },
    attr: function (node, name, value) {
      if (node) node.setAttribute(name, String(value));
    }
  };

  function twoDigits(value) { return value < 10 ? '0' + value : String(value); }

  function timestamp(value) {
    var parsed = Date.parse(value || '');
    return isNaN(parsed) ? 0 : parsed;
  }

  function finiteNumber(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback;
    var number = Number(value);
    return isFinite(number) ? number : fallback;
  }

  function clockText(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return '--:--';
    return twoDigits(date.getHours()) + ':' + twoDigits(date.getMinutes());
  }

  function isQuiet(date) {
    var hour = (date || new Date()).getHours();
    return hour >= settings.quietStart && hour < settings.quietEnd;
  }

  function millisecondsUntilMorning(date) {
    var now = date || new Date();
    var morning = new Date(now.getFullYear(), now.getMonth(), now.getDate(), settings.quietEnd, 0, 5, 0);
    return Math.max(1000, morning.getTime() - now.getTime());
  }

  function updateFreshness() {
    var lastUpdate = state.latest && state.latest.updatedAt;
    var updateAt = timestamp(lastUpdate);
    var age = updateAt ? Math.floor((Date.now() - updateAt) / 60000) : 99999;
    var lastClock = clockText(lastUpdate);
    var status = ui.find('dataStatus');
    var alert = ui.find('dataAlert');
    if (state.latest) ui.text('relTime', age < 1 ? '刚刚更新' : age + '分钟前更新');
    if (isQuiet()) {
      ui.nodeText(status, '已用 · 夜间省电 · 08:00恢复');
      ui.className(status, '');
      ui.nodeText(alert, '');
      ui.className(alert, 'alert');
      fitLayout();
      return;
    }
    if (!state.latest || age > 15) {
      ui.nodeText(status, '已用 · 离线 · 最后 ' + lastClock);
      ui.className(status, 'warn');
      ui.nodeText(alert, '电脑或数据链路已离线 · 最后在线 ' + lastClock);
      ui.className(alert, 'alert on');
      fitLayout();
      return;
    }
    if (age >= 7) {
      ui.nodeText(status, '已用 · 延迟 ' + age + ' 分钟 · ' + lastClock);
      ui.className(status, 'warn');
      ui.nodeText(alert, '实时数据延迟 ' + age + ' 分钟 · 正在显示最后一次结果');
      ui.className(alert, 'alert on');
      fitLayout();
      return;
    }
    ui.nodeText(status, '已用 · 实时 · ' + lastClock);
    ui.className(status, '');
    ui.nodeText(alert, '');
    ui.className(alert, 'alert');
    fitLayout();
  }

  function updateClock() {
    var now = new Date();
    ui.text('dtTime', twoDigits(now.getHours()) + ':' + twoDigits(now.getMinutes()));
    ui.text('dtDate', now.getFullYear() + '年' + (now.getMonth() + 1) + '月' + now.getDate() + '日');
    ui.text('dtWeek', weekdays[now.getDay()]);
    updateFreshness();
  }

  function queryValue(name) {
    var match = String(win.location && win.location.search || '').match(new RegExp('[?&]' + name + '=([^&]*)'));
    return match ? decodeURIComponent(match[1]) : null;
  }

  function updateBattery() {
    var percentText = queryValue('battery');
    var chargeText = queryValue('charging');
    var percent = percentText !== null ? Number(percentText) : null;
    var charging = chargeText === '1';
    var device = win.KINDLE_DEVICE;
    if (device) {
      if (typeof device.battery === 'number') percent = device.battery;
      if (typeof device.charging === 'boolean') charging = device.charging;
      if (device.charging === 0 || device.charging === 1) charging = device.charging === 1;
    }
    if (percent === null || isNaN(percent)) return;
    percent = Math.max(0, Math.min(100, percent));
    ui.text('batPct', '电量 ' + (charging ? '⚡ ' : '') + Math.round(percent) + '%');
  }

  function fitLayout() {
    var width = Number(win.innerWidth || (doc.documentElement && doc.documentElement.clientWidth) || 600);
    var height = Number(win.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 800);
    var scale = Math.min(2, Math.max(0.64, Math.min(width / 536, height / 724)));
    var body = doc.body;
    var overflow;
    var pass;
    function applyScale(value) {
      if (body) body.style.fontSize = (16 * value) + 'px';
    }
    for (pass = 0; pass < 3; pass += 1) {
      applyScale(scale);
      overflow = body ? body.scrollHeight - body.clientHeight : 0;
      if (overflow <= 1 || !body) break;
      scale = Math.max(0.64, scale * body.clientHeight / body.scrollHeight);
    }
  }

  function attachScript(url, onSuccess, onFailure, timeoutMs) {
    var script = doc.createElement('script');
    var settled = false;
    var timer = null;
    function finish(callback) {
      if (settled) return;
      settled = true;
      if (timer) win.clearTimeout(timer);
      if (script.parentNode) script.parentNode.removeChild(script);
      if (callback) callback();
    }
    script.async = true;
    script.src = url;
    script.onload = function () { finish(onSuccess); };
    script.onerror = function () { finish(onFailure); };
    if (timeoutMs) timer = win.setTimeout(function () { finish(onFailure); }, timeoutMs);
    doc.getElementsByTagName('head')[0].appendChild(script);
  }

  function requestDeviceStatus() {
    attachScript('device-status.js?_=' + Date.now(), updateBattery, function () {}, 4000);
  }

  function windowTitle(value) {
    var name = String(value || '');
    if (/5小时|5\s*h/i.test(name)) return '5小时';
    if (/7天|周|week/i.test(name)) return '周';
    if (/月|month/i.test(name)) return '月';
    return name || '额度';
  }

  function remainingTime(value) {
    var remaining = timestamp(value) - Date.now();
    var minutes;
    var days;
    var hours;
    if (!value || !remaining || remaining <= 0) return '↻ 重置时间未知';
    minutes = Math.ceil(remaining / 60000);
    days = Math.floor(minutes / 1440);
    hours = Math.floor((minutes % 1440) / 60);
    minutes %= 60;
    if (days) return '↻ ' + days + '天' + (hours ? hours + '时' : '');
    if (hours) return '↻ ' + hours + '时' + (minutes ? twoDigits(minutes) + '分' : '');
    return '↻ ' + minutes + '分钟';
  }

  function clearChildren(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function makeQuotaRow(quotaWindow) {
    var row = doc.createElement('div');
    var label = doc.createElement('div');
    var name = doc.createElement('span');
    var pct = doc.createElement('span');
    var bar = doc.createElement('div');
    var fill = doc.createElement('div');
    var reset = doc.createElement('div');
    var value = finiteNumber(quotaWindow && quotaWindow.usedPct, null);
    var display = value === null ? '--' : (Math.round(value * 10) / 10) + '%';
    var barValue = value === null ? 0 : Math.max(0, Math.min(100, value));
    row.className = 'quota-row';
    label.className = 'quota-label';
    name.className = 'quota-name';
    pct.className = 'quota-pct';
    bar.className = 'quota-bar';
    fill.className = 'quota-fill';
    reset.className = 'quota-reset';
    ui.nodeText(name, windowTitle(quotaWindow && quotaWindow.name));
    ui.nodeText(pct, display);
    ui.nodeText(reset, (quotaWindow && quotaWindow.detailText) || remainingTime(quotaWindow && quotaWindow.resetAt));
    fill.style.width = barValue + '%';
    label.appendChild(name);
    label.appendChild(pct);
    bar.appendChild(fill);
    row.appendChild(label);
    row.appendChild(bar);
    row.appendChild(reset);
    return row;
  }

  function makeEmptyRow(source) {
    var row = makeQuotaRow({ name: source && source.disabled ? '未启用' : '获取失败', usedPct: null, detailText: source && source.disabled ? '↻ 已关闭' : '↻ 等待下次采集' });
    row.className += ' quota-empty';
    return row;
  }

  function sortWindows(windows) {
    return windows.slice().sort(function (left, right) {
      var leftName = String(left && left.name || '');
      var rightName = String(right && right.name || '');
      var leftRank = /5小时|5\s*h/i.test(leftName) ? 0 : (/周|week|7天/i.test(leftName) ? 1 : 2);
      var rightRank = /5小时|5\s*h/i.test(rightName) ? 0 : (/周|week|7天/i.test(rightName) ? 1 : 2);
      return leftRank - rightRank;
    });
  }

  function updateQuotaCard(cardId, source, windows) {
    var card = ui.find(cardId);
    var sourceNode;
    var sourceLabel;
    var rows;
    var index;
    if (!card) return;
    sourceNode = card.querySelector('.quota-source');
    sourceLabel = cardId === 'cardCodex'
      ? 'OpenAI'
      : (cardId === 'cardGemini' ? 'Antigravity' : 'Antigravity · 共享');
    if (sourceNode) ui.nodeText(sourceNode, source && source.stale ? '上次成功 · ' + sourceLabel : sourceLabel);
    rows = card.querySelector('.quota-rows');
    if (!rows) return;
    clearChildren(rows);
    windows = source && source.ok && windows ? sortWindows(windows) : [];
    if (!windows.length) rows.appendChild(makeEmptyRow(source));
    else for (index = 0; index < windows.length; index += 1) rows.appendChild(makeQuotaRow(windows[index]));
    ui.className(card, 'quota-card' + (cardId === 'cardClaudeShared' ? ' last' : '') + (source && source.stale ? ' stale' : ''));
  }

  function groupWindows(source, shared) {
    var windows = source && Array.isArray(source.windows) ? source.windows : [];
    var grouped = [];
    var index;
    var group;
    var isShared;
    var hasGroups = false;
    for (index = 0; index < windows.length; index += 1) {
      group = String(windows[index] && windows[index].group || '').toLowerCase();
      if (group) hasGroups = true;
      isShared = /claude|gpt|3p/.test(group);
      if (!group && !hasGroups) isShared = false;
      if (shared === isShared) grouped.push(windows[index]);
    }
    return grouped;
  }

  function selectWeatherIcon(key, description) {
    var text = (String(key || '') + ' ' + String(description || '')).toLowerCase();
    if (/thunder|雷/.test(text)) return 'ϟ';
    if (/snow|雪/.test(text)) return '❄';
    if (/rain|wet|雨/.test(text)) return '☂';
    if (/fog|mist|haze|雾/.test(text)) return '≋';
    if (/clear|sun|晴/.test(text)) return '☀';
    return '☁';
  }

  function updateWeather(weather) {
    var temp;
    var feels;
    var humidity;
    var description;
    var conditionNode;
    if (!weather || !weather.ok) return;
    temp = finiteNumber(weather.tempC, null);
    feels = finiteNumber(weather.feelsLikeC, null);
    humidity = finiteNumber(weather.humidity, null);
    description = String(weather.description || '天气').replace(/^\s+|\s+$/g, '');
    ui.text('weatherTemp', temp === null ? '--°' : Math.round(temp) + '°');
    ui.text('weatherCondition', description);
    conditionNode = ui.find('weatherCondition');
    if (conditionNode) {
      conditionNode.style.fontSize = (description.length >= 5 ? 1.35 : (description.length > 3 ? 1.65 : 2.2)) + 'em';
    }
    ui.text('weatherDetail', '体感 ' + (feels === null ? '--' : Math.round(feels)) + '° · 湿度 ' + (humidity === null ? '--' : Math.round(humidity)) + '%');
  }

  function updateQuote(quote) {
    var textNode = doc.querySelector('.quote-text');
    var sourceNode = doc.querySelector('.quote-src');
    if (!quote || !quote.text) return;
    ui.nodeText(textNode, quote.text);
    if (quote.source) ui.nodeText(sourceNode, '— ' + quote.source);
  }

  function present(data) {
    var google;
    if (!data || !data.updatedAt || !data.sources) return;
    if (state.renderedAt && timestamp(data.updatedAt) < timestamp(state.renderedAt)) return;
    state.latest = data;
    if (data.updatedAt !== state.renderedAt) {
      state.renderedAt = data.updatedAt;
      google = data.sources.google;
      updateWeather(data.weather);
      updateQuotaCard('cardCodex', data.sources.codex, data.sources.codex && data.sources.codex.windows);
      updateQuotaCard('cardGemini', google, groupWindows(google, false));
      updateQuotaCard('cardClaudeShared', google, groupWindows(google, true));
      updateQuote(data.quote);
    }
    updateFreshness();
    fitLayout();
  }

  function cacheBust(url) { return url + (url.indexOf('?') < 0 ? '?' : '&') + '_=' + Date.now(); }

  function probeUrl(url) { return url.replace(/\/data\.js(?:\?.*)?$/, '/quota-probe.js'); }

  function clearProbeMarker() {
    try {
      win.DASH_QUOTA_SERVER = 0;
      delete win.DASH_QUOTA_SERVER;
    } catch (error) { /* ignore */ }
  }

  function validSnapshot(data) {
    return !!(data && data.updatedAt && data.sources);
  }

  function finishRefresh() { state.refreshing = false; }

  function fallbackToLocal() {
    attachScript(cacheBust(settings.fallbackData), function () {
      present(win.DASH_DATA);
      finishRefresh();
    }, function () { finishRefresh(); }, settings.dataTimeout);
  }

  function tryEndpoints() {
    var order = [];
    var attempted = 0;
    var index;
    function addIndex(value) {
      if (value >= 0 && value < candidates.length && order.indexOf(value) < 0) order.push(value);
    }
    addIndex(0);
    addIndex(state.savedIndex);
    for (index = 1; index < candidates.length; index += 1) addIndex(index);
    function attempt() {
      var endpoint;
      var probe;
      if (attempted >= order.length) { fallbackToLocal(); return; }
      index = order[attempted];
      attempted += 1;
      endpoint = candidates[index];
      probe = probeUrl(endpoint);
      clearProbeMarker();
      attachScript(cacheBust(probe), function () {
        var previousData;
        if (win.DASH_QUOTA_SERVER !== 1) {
          clearProbeMarker();
          attempt();
          return;
        }
        clearProbeMarker();
        previousData = win.DASH_DATA;
        attachScript(cacheBust(endpoint), function () {
          var nextData = win.DASH_DATA;
          if (!validSnapshot(nextData) || nextData === previousData) {
            attempt();
            return;
          }
          state.savedIndex = index;
          writeCookie('dash_idx', index);
          present(nextData);
          finishRefresh();
        }, attempt, settings.dataTimeout);
      }, attempt, settings.probeTimeout);
    }
    attempt();
  }

  function refresh() {
    if (state.refreshing) return;
    state.refreshing = true;
    requestDeviceStatus();
    tryEndpoints();
  }

  function scheduleRefresh() {
    var now = new Date();
    var milliseconds = now.getTime();
    var delay;
    if (isQuiet(now)) delay = millisecondsUntilMorning(now);
    else {
      delay = (settings.pollOffset - (milliseconds % settings.pollEvery) + settings.pollEvery) % settings.pollEvery;
      if (delay < 250) delay += settings.pollEvery;
    }
    win.setTimeout(function () {
      if (!isQuiet()) refresh();
      scheduleRefresh();
    }, delay);
  }

  function scheduleMinuteClock() {
    var now = new Date();
    var delay = isQuiet(now) ? millisecondsUntilMorning(now) : 60000 - (now.getTime() % 60000) + 100;
    win.setTimeout(function () { updateClock(); scheduleMinuteClock(); }, delay);
  }

  present(win.DASH_DATA);
  fitLayout();
  win.onresize = fitLayout;
  updateClock();
  updateBattery();
  if (!isQuiet()) refresh();
  scheduleRefresh();
  scheduleMinuteClock();
}(window, document));
