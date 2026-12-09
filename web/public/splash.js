// Runs before the app bundle (the CSP forbids inline scripts, so this is a small file).
// 1) theme from the last visit, so the loading screen is not a flash of the wrong colour
// 2) "welcome back" with the avatar and first name from the last visit
// 3) a status line that says what is happening while the app loads
(function () {
  var root = document.documentElement;
  try {
    var t = localStorage.getItem('itc_theme');
    var c = JSON.parse(localStorage.getItem('itc-host-console') || 'null');
    if (c && c.theme) t = c.theme;
    if (t === 'system') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    root.dataset.theme = t === 'light' ? 'light' : 'dark';
  } catch (e) { root.dataset.theme = 'dark'; }

  var sp = document.getElementById('splash');
  if (!sp) return;
  try {
    var a = localStorage.getItem('itc_avatar');
    var n = (localStorage.getItem('itc_name') || '').split(' ')[0].slice(0, 24);
    if (a && /^https:\/\/avatars\.githubusercontent\.com\//.test(a)) {
      var img = document.getElementById('splash-avatar');
      img.onload = function () { sp.classList.add('has-user'); };
      img.src = a;
      if (n) document.getElementById('splash-hi').textContent = 'Xush kelibsiz, ' + n;
    }
  } catch (e) { /* storage blocked: no greeting */ }

  var lines = ['Serverga ulanmoqda…', 'Sessiya tekshirilmoqda…', 'Loyihalaringiz yuklanmoqda…', 'Deyarli tayyor…'];
  var el = document.getElementById('splash-text');
  var i = 0;
  var tick = setInterval(function () {
    if (!document.body.contains(sp) || sp.classList.contains('gone') || i >= lines.length - 1) { clearInterval(tick); return; }
    el.classList.add('swap');
    setTimeout(function () { el.textContent = lines[++i]; el.classList.remove('swap'); }, 250);
  }, 1500);
})();
