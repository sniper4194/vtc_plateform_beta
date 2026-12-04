(() => {
  const root = document.documentElement;
  const body = document.body;
  root.classList.add("js");

  // Rideau de chargement : seulement sur l'accueil, une fois par visite.
  const isHome = /^\/(index\.html)?$/.test(location.pathname);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (isHome && !reduce && !sessionStorage.getItem("hopcab-seen")) {
    sessionStorage.setItem("hopcab-seen", "1");
    const c = document.createElement("div");
    c.className = "curtain";
    c.setAttribute("aria-hidden", "true");
    c.innerHTML = "<b>HopCab</b>";
    body.prepend(c);
    const go = () => setTimeout(() => { body.classList.add("ready"); setTimeout(() => c.remove(), 1500); }, 350);
    if (document.readyState === "complete") go(); else addEventListener("load", go);
    setTimeout(() => { body.classList.add("ready"); }, 3000);
  }

  // Menu rond : le bouton se déploie en plein écran (petits écrans).
  const nav = document.querySelector("header.top nav");
  const bar = document.querySelector("header.top .wrap");
  if (nav && bar) {
    const overlay = document.createElement("div");
    overlay.className = "overlay";
    overlay.id = "menu";
    const n = document.createElement("nav");
    n.setAttribute("aria-label", "Menu");
    nav.querySelectorAll("a").forEach((a) => {
      const l = document.createElement("a");
      l.href = a.getAttribute("href");
      l.textContent = a.textContent;
      n.appendChild(l);
    });
    overlay.appendChild(n);
    body.appendChild(overlay);
    const b = document.createElement("button");
    b.className = "burger";
    b.type = "button";
    b.setAttribute("aria-label", "Menu");
    b.setAttribute("aria-expanded", "false");
    b.setAttribute("aria-controls", "menu");
    b.innerHTML = "<i></i><i></i><i></i>";
    bar.appendChild(b);
    const toggle = (open) => {
      body.classList.toggle("menu-open", open);
      b.setAttribute("aria-expanded", String(open));
      body.style.overflow = open ? "hidden" : "";
    };
    b.addEventListener("click", () => toggle(!body.classList.contains("menu-open")));
    overlay.addEventListener("click", (e) => { if (e.target.closest("a")) toggle(false); });
    addEventListener("keydown", (e) => { if (e.key === "Escape") toggle(false); });
  }

  // Apparition au défilement.
  const els = document.querySelectorAll(".card, .trust li, .flow li, table, .doc");
  els.forEach((el) => el.classList.add("reveal"));
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }), { threshold: 0.12 });
    els.forEach((el) => io.observe(el));
  } else els.forEach((el) => el.classList.add("in"));
})();
