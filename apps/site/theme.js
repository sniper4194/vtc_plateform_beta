(() => {
  const images = {
    classique: "/img/hopcab-driver-classique.png",
    nuit: "/img/hopcab-driver-nuit.png",
    prestige: "/img/hopcab-driver-prestige.png",
    aeroport: "/img/hopcab-driver-aeroport.png",
  };
  const root = document.documentElement;
  const select = document.querySelector("[data-theme-select]");
  const allowed = Object.keys(images);
  const saved = localStorage.getItem("hopcab-theme");
  const initial = allowed.includes(saved) ? saved : "classique";
  function apply(theme) {
    if (!allowed.includes(theme)) return;
    root.dataset.theme = theme;
    document.querySelectorAll("[data-theme-phone]").forEach((img) => {
      img.src = images[theme];
    });
    if (select) select.value = theme;
    localStorage.setItem("hopcab-theme", theme);
  }
  select?.addEventListener("change", (event) => apply(event.target.value));
  apply(initial);
})();
