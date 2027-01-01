(() => {
  const root = document.documentElement;
  const button = document.getElementById("gumbo-theme-toggle");
  const icon = button?.querySelector(".gumbo-theme-icon");
  const key = "gumbo-store-theme-v1";

  const applyTheme = (theme) => {
    const selected = theme === "light" ? "light" : "dark";
    root.dataset.gumboTheme = selected;
    root.style.colorScheme = selected;
    if (icon) icon.textContent = selected === "dark" ? "☼" : "☾";
    if (button) {
      const label = selected === "dark" ? "Ativar tema claro" : "Ativar tema escuro";
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", selected === "dark" ? "#080d18" : "#f5f7fb");
  };

  let saved = "dark";
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark") saved = value;
  } catch {}
  applyTheme(saved);

  button?.addEventListener("click", () => {
    const next = root.dataset.gumboTheme === "dark" ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem(key, next); } catch {}
  });

  // Realce discreto ao navegar por âncoras; não interfere no fluxo de compra.
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener("click", () => {
      const nav = document.getElementById("mobile-nav");
      const menu = document.getElementById("menu-toggle");
      if (nav?.classList.contains("open")) {
        nav.classList.remove("open");
        menu?.setAttribute("aria-expanded", "false");
      }
    });
  });
})();
