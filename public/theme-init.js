(function () {
  try {
    var saved = localStorage.getItem('asopalav-theme');
    var metaColorScheme = document.querySelector('meta[name="color-scheme"]');
    if (saved === 'light') {
      document.documentElement.classList.remove('dark', 'soft-dark');
      document.documentElement.setAttribute('data-theme', 'light');
      document.documentElement.style.colorScheme = 'light';
      if (metaColorScheme) metaColorScheme.setAttribute('content', 'light');
    } else if (saved === 'soft-dark') {
      document.documentElement.classList.add('dark', 'soft-dark');
      document.documentElement.setAttribute('data-theme', 'soft-dark');
      document.documentElement.style.colorScheme = 'dark';
      if (metaColorScheme) metaColorScheme.setAttribute('content', 'dark');
    } else {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('soft-dark');
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.style.colorScheme = 'dark';
      if (metaColorScheme) metaColorScheme.setAttribute('content', 'dark');
    }
  } catch (e) {}
})();
