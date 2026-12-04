// Appearance (theme and accent), as in openGym. A classic script loaded in <head> before the stylesheet paints, so a light
// theme or another accent never flashes dark green first. Stored in localStorage "liftiq-appearance": { theme, accent }.
// theme: "system" (follow the phone) | "dark" | "light". accent: one of ACCENTS (default "lime", openGym's green).
(function () {
  var KEY = "liftiq-appearance";
  var ACCENTS = ["lime", "sky", "orange", "violet", "pink", "red", "teal", "gold"];
  var THEMES = ["system", "dark", "light"];
  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
      return { theme: THEMES.indexOf(v.theme) >= 0 ? v.theme : "system", accent: ACCENTS.indexOf(v.accent) >= 0 ? v.accent : "lime" };
    } catch (e) {
      return { theme: "system", accent: "lime" };
    }
  }
  function apply(a) {
    var root = document.documentElement;
    if (a.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", a.theme);
    if (a.accent === "lime") root.removeAttribute("data-accent");
    else root.setAttribute("data-accent", a.accent);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      var light = a.theme === "light" || (a.theme === "system" && window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches);
      meta.setAttribute("content", light ? "#f2f2f7" : "#000000");
    }
  }
  function set(patch) {
    var a = read();
    for (var k in patch) a[k] = patch[k];
    try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* private mode: applies for this visit */ }
    apply(a);
    return read();
  }
  apply(read());
  if (window.matchMedia) {
    var mq = matchMedia("(prefers-color-scheme: light)");
    var onChange = function () { apply(read()); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
  }
  window.LiftIQAppearance = { read: read, set: set, ACCENTS: ACCENTS, THEMES: THEMES };
})();
