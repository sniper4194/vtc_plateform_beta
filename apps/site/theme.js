(() => {
  const images = {
    classique: "/img/clicab-driver-classique.png",
    nuit: "/img/clicab-driver-nuit.png",
    prestige: "/img/clicab-driver-prestige.png",
    aeroport: "/img/clicab-driver-aeroport.png",
  };
  const root = document.documentElement;
  const select = document.querySelector("[data-theme-select]");
  const allowed = Object.keys(images);
  const saved = localStorage.getItem("clicab-theme");
  const initial = allowed.includes(saved) ? saved : "classique";
  function apply(theme) {
    if (!allowed.includes(theme)) return;
    root.dataset.theme = theme;
    document.querySelectorAll("[data-theme-phone]").forEach((img) => {
      img.src = images[theme];
    });
    if (select) select.value = theme;
    localStorage.setItem("clicab-theme", theme);
  }
  select?.addEventListener("change", (event) => apply(event.target.value));
  apply(initial);
})();
