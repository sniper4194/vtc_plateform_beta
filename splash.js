/* Écran d'ouverture HopCab : seulement sur l'accueil, une fois par session de navigation,
   jamais pour qui a demandé de réduire les animations. Durée : 1,2 s minimum, 3,5 s maximum. */
(function () {
  var root = document.documentElement;
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var seen = false;
  try { seen = sessionStorage.getItem("hc-splash") === "1"; sessionStorage.setItem("hc-splash", "1"); } catch (e) { /* stockage bloqué : on montre l'écran */ }
  if (reduce || seen) return;
  root.classList.add("hc-splash-on");

  var start = Date.now();
  var NOMINAL = 1800; // fin de la « respiration »
  var MIN = 1200;     // anti-flash
  var MAX = 3500;     // sortie forcée (sortie comprise)
  var OUT = 600;
  var done = false;

  function finish() {
    if (done) return; done = true;
    var el = document.querySelector("div.hc-splash");
    if (!el) { root.classList.remove("hc-splash-on"); return; }
    el.classList.add("hc-out");
    setTimeout(function () {
      root.classList.remove("hc-splash-on");
      if (el.parentNode) el.parentNode.removeChild(el);
    }, OUT);
  }
  function whenReady() {
    var wait = Math.max(NOMINAL, MIN) - (Date.now() - start);
    setTimeout(finish, Math.max(0, wait));
  }
  if (document.readyState === "complete") whenReady(); else window.addEventListener("load", whenReady);
  setTimeout(finish, MAX - OUT);
  // Un toucher, un clic ou une touche passe l'animation.
  document.addEventListener("DOMContentLoaded", function () {
    var el = document.querySelector("div.hc-splash");
    if (el) el.addEventListener("click", finish);
  });
  window.addEventListener("keydown", finish, { once: true });
})();
