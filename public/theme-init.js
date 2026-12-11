try {
  if (window.localStorage.getItem('al-rally-theme') === 'dark') {
    document.documentElement.classList.add('dark');
  }
} catch {
  // Ignore restricted storage access
}
