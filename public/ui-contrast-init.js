(function () {
  try {
    var value = window.localStorage.getItem('termforge.ui-contrast.v1');
    if (value === 'high' || value === 'default') {
      document.documentElement.setAttribute('data-contrast', value);
    }
  } catch {
    // Blocked storage must not block rendering or contrast preference fallback.
  }
})();
