// Optional: set the expected return time to show a live countdown, e.g. "2026-12-28T18:00:00+05:30". Leave empty to hide it.
var RETURN_AT = "";
(function () {
  var el = document.getElementById("eta");
  var t = RETURN_AT ? new Date(RETURN_AT).getTime() : NaN;
  if (!el || isNaN(t)) return;
  el.hidden = false;
  (function tick() {
    var d = t - Date.now();
    if (d <= 0) {
      el.textContent = "We’re almost ready. Please refresh in a few minutes.";
      return;
    }
    var h = Math.floor(d / 3600000);
    var m = Math.floor((d % 3600000) / 60000);
    var s = Math.floor((d % 60000) / 1000);
    el.textContent =
      "Expected back in " + (h ? h + "h " : "") + m + "m" + (h ? "" : " " + s + "s");
    setTimeout(tick, d > 60000 ? 15000 : 1000);
  })();
})();
