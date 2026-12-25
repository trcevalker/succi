// Runs before the first paint so the page never flashes the other theme.
(function () {
  var theme = 'winter';
  try { theme = localStorage.getItem('yarrix.theme.v1') === 'dark' ? 'dark' : 'winter'; } catch (error) { /* private mode */ }
  document.documentElement.dataset.theme = theme;
})();
