// Applies the last-used theme before first paint to avoid a light/dark flash.
(function () {
  try {
    var theme = localStorage.getItem('openpos.theme');
    if (theme) document.documentElement.setAttribute('data-theme', theme);
  } catch (error) { /* Storage may be unavailable. */ }
})();
