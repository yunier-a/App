(() => {
  const THEME_KEY = "nexa:theme";
  const root = document.documentElement;
  const systemPrefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  let savedTheme = null;

  try {
    const storedTheme = localStorage.getItem(THEME_KEY);
    if (storedTheme === "light" || storedTheme === "dark") savedTheme = storedTheme;
  } catch (error) {
    console.error("No se pudo leer el tema guardado:", error);
  }

  root.dataset.theme = savedTheme || (systemPrefersLight ? "light" : "dark");

  function updateThemeButton(theme) {
    const button = document.getElementById("btn-theme-toggle");
    if (!button) return;

    const nextTheme = theme === "dark" ? "claro" : "oscuro";
    const icon = button.querySelector(".theme-toggle-icon");
    if (icon) icon.textContent = theme === "dark" ? "☀" : "☾";
    button.setAttribute("aria-label", `Cambiar a modo ${nextTheme}`);
    button.setAttribute("title", `Cambiar a modo ${nextTheme}`);
    button.setAttribute("aria-pressed", String(theme === "dark"));
  }

  function initializeThemeButton() {
    document.body.dataset.theme = root.dataset.theme;
    updateThemeButton(root.dataset.theme);

    const button = document.getElementById("btn-theme-toggle");
    if (!button) return;

    button.addEventListener("click", () => {
      const nextTheme = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = nextTheme;
      document.body.dataset.theme = nextTheme;
      updateThemeButton(nextTheme);

      try {
        localStorage.setItem(THEME_KEY, nextTheme);
      } catch (error) {
        console.error("No se pudo guardar el tema seleccionado:", error);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeThemeButton, { once: true });
  } else {
    initializeThemeButton();
  }
})();
