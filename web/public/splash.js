// Runs before the app bundle (the CSP forbids inline scripts, so this is a tiny file):
// shows the signed-in user's avatar inside the loading ring right away, from the last visit.
(function () {
  try {
    var a = localStorage.getItem('itc_avatar');
    if (a && /^https:\/\/avatars\.githubusercontent\.com\//.test(a)) {
      var img = document.getElementById('splash-avatar');
      img.src = a;
      img.onload = function () { document.getElementById('splash').classList.add('has-avatar'); };
    }
  } catch (e) { /* storage blocked: the logo stays */ }
})();
