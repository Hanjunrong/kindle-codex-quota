/* Keep the hostname first, then try the current LAN address and legacy ranges. */
window.DASH_LIVE_ENDPOINTS = (function () {
  var list = [
    'http://MacBook-Pro.local:8000/data.js',
    'http://192.168.0.100:8000/data.js'
  ];
  var i;
  for (i = 101; i <= 120; i += 1) list.push('http://192.168.0.' + i + ':8000/data.js');
  for (i = 0; i <= 20; i += 1) list.push('http://192.168.0.' + i + ':8000/data.js');
  return list;
}());
window.DASH_LIVE_ENDPOINT = window.DASH_LIVE_ENDPOINTS[0];
