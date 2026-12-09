(() => {
  const THEME_KEY = "nexa:theme";
  const SKIN_KEY = "nexa:skin";
  const THEMES = new Set(["aurora", "ocean", "sunset", "forest", "mono"]);
  const root = document.documentElement;
  let savedTheme = null;
  let savedSkin = null;

  try {
    const storedTheme = localStorage.getItem(THEME_KEY);
    const storedSkin = localStorage.getItem(SKIN_KEY);
    if (storedTheme === "light" || storedTheme === "dark") savedTheme = storedTheme;
    if (THEMES.has(storedSkin)) savedSkin = storedSkin;
  } catch (error) {
    console.error("No se pudieron leer las preferencias de apariencia:", error);
  }

  root.dataset.theme = savedTheme || "dark";
  root.dataset.skin = savedSkin || "aurora";

  function updateThemeButton(theme) {
    const button = document.getElementById("btn-theme-toggle");
    if (!button) return;

    const nextTheme = theme === "dark" ? "claro" : "oscuro";
    const icon = button.querySelector(".theme-toggle-icon");
    if (icon) icon.textContent = theme === "dark" ? "☀" : "☾";
    button.setAttribute("aria-label", `Cambiar a modo ${nextTheme}`);
    button.setAttribute("title", `Cambiar a modo ${nextTheme}`);
    button.setAttribute("aria-pressed", String(theme === "dark"));
    const themeSelect = document.getElementById("settings-theme-select");
    if (themeSelect) themeSelect.value = theme;
  }

  function setTheme(theme) {
    if (theme !== "light" && theme !== "dark") return;
    root.dataset.theme = theme;
    document.body.dataset.theme = theme;
    updateThemeButton(theme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = theme === "dark" ? "#101114" : "#f7f8fb";

    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (error) {
      console.error("No se pudo guardar el modo de color:", error);
    }
  }

  function setSkin(skin) {
    if (!THEMES.has(skin)) return;
    root.dataset.skin = skin;
    document.body.dataset.skin = skin;
    document.querySelectorAll(".theme-palette-option").forEach((option) => {
      option.setAttribute("aria-pressed", String(option.dataset.skin === skin));
    });

    try {
      localStorage.setItem(SKIN_KEY, skin);
    } catch (error) {
      console.error("No se pudo guardar la paleta seleccionada:", error);
    }
  }

  function initializeAppearanceControls() {
    document.body.dataset.theme = root.dataset.theme;
    document.body.dataset.skin = root.dataset.skin;
    updateThemeButton(root.dataset.theme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = root.dataset.theme === "dark" ? "#101114" : "#f7f8fb";

    const themeButton = document.getElementById("btn-theme-toggle");
    if (themeButton) {
      themeButton.addEventListener("click", () => {
        setTheme(root.dataset.theme === "dark" ? "light" : "dark");
      });
    }
    const themeSelect = document.getElementById("settings-theme-select");
    if (themeSelect) {
      themeSelect.value = root.dataset.theme;
      themeSelect.addEventListener("change", () => setTheme(themeSelect.value));
    }

    const picker = document.querySelector(".theme-picker-wrap");
    const pickerButton = document.getElementById("btn-theme-presets");
    const pickerMenu = document.getElementById("theme-palette-menu");
    if (!picker || !pickerButton || !pickerMenu) return;

    document.querySelectorAll(".theme-palette-option").forEach((option) => {
      option.setAttribute("aria-pressed", String(option.dataset.skin === root.dataset.skin));
      option.addEventListener("click", () => {
        setSkin(option.dataset.skin);
        pickerMenu.hidden = true;
        pickerButton.setAttribute("aria-expanded", "false");
        pickerButton.focus();
      });
    });

    pickerButton.addEventListener("click", () => {
      pickerMenu.hidden = !pickerMenu.hidden;
      pickerButton.setAttribute("aria-expanded", String(!pickerMenu.hidden));
      if (!pickerMenu.hidden) {
        pickerMenu.querySelector(".theme-palette-option[aria-pressed='true']")?.focus();
      }
    });

    document.addEventListener("click", (event) => {
      if (!picker.contains(event.target)) {
        pickerMenu.hidden = true;
        pickerButton.setAttribute("aria-expanded", "false");
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !pickerMenu.hidden) {
        pickerMenu.hidden = true;
        pickerButton.setAttribute("aria-expanded", "false");
        pickerButton.focus();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeAppearanceControls, { once: true });
  } else {
    initializeAppearanceControls();
  }
})();
