(() => {
  const seasonColors = {
    spring: "#3d7c2d",
    summer: "#0b75b5",
    autumn: "#a6401b",
    winter: "#123c78",
  };
  let activeSeason = "";

  function getCurrentSeason() {
    const month = new Date().getMonth();
    if (month >= 2 && month <= 4) return "spring";
    if (month >= 5 && month <= 7) return "summer";
    if (month >= 8 && month <= 10) return "autumn";
    return "winter";
  }

  function updateSeasonalIcons() {
    const season = getCurrentSeason();
    if (season === activeSeason) return;
    activeSeason = season;

    const asset = (size) => `/seasonal-icons/nexa-${season}-${size}.png?v=seasonal-icons-v1`;
    const favicon = document.querySelector('link[rel="icon"]');
    const appleTouchIcon = document.querySelector('link[rel="apple-touch-icon"]');
    const manifest = document.querySelector('link[rel="manifest"]');
    const brandIcon = document.querySelector(".brand-icon");
    const themeColor = document.querySelector('meta[name="theme-color"]');

    if (favicon) favicon.href = asset(32);
    if (appleTouchIcon) appleTouchIcon.href = asset(180);
    if (manifest) manifest.href = `/site.webmanifest?season=${season}&v=seasonal-icons-v1`;
    if (brandIcon) brandIcon.src = asset(192);
    if (themeColor) themeColor.content = seasonColors[season];
    document.documentElement.dataset.season = season;
  }

  updateSeasonalIcons();
  window.setInterval(updateSeasonalIcons, 12 * 60 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) updateSeasonalIcons();
  });
})();
