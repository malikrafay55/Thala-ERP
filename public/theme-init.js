// Applies the saved theme before the first paint so dark mode never flashes white.
// An external file because the Content Security Policy allows no inline script.
(function () {
  try {
    var pref = localStorage.getItem("thalas-theme") || "system";
    var dark =
      pref === "dark" ||
      (pref === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  } catch (e) {
    // Storage blocked: the app follows Windows until a choice is made.
  }
})();
