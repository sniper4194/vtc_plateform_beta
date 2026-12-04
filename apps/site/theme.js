(() => {
  const images = {
    classique: "img/hopcab-driver-classique.png",
    signature: "img/hopcab-driver-signature.png",
    prestige: "img/hopcab-driver-prestige.png",
    // Pas encore de capture de l'application dans ces deux thèmes : capture Classique en attendant.
    ambre: "img/hopcab-driver-classique.png",
    menthe: "img/hopcab-driver-classique.png",
  };
  // Mêmes 3 thèmes que l'application chauffeur ; anciens choix repris (Nuit → Signature, Aéroport → Classique).
  const former = { nuit: "signature", aeroport: "classique", original: "classique" };
  const root = document.documentElement;
  const select = document.querySelector("[data-theme-select]");
  const allowed = Object.keys(images);
  const stored = localStorage.getItem("hopcab-theme") ?? localStorage.getItem("clicab-theme");
  const saved = former[stored] ?? stored;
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
