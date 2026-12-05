/* Choix du thème du site (demande de l'utilisateur du 05/12/2026 : « les deux thèmes partout, à la personne de choisir ») :
   « Classique » (par défaut) ou « Menthe » (couleurs du deuxième logo HopCab). Le choix reste dans ce navigateur.
   Chargé dans <head> AVANT l'affichage, pour éviter un éclair de l'autre thème. Sans JavaScript : Classique. */
(function () {
  var KEY = "hopcab-site-theme";
  var root = document.documentElement;
  // Logo de chaque thème : version claire HopCab (Classique) ou logo menthe (Menthe).
  var LOGOS = {
    "img/logo-hopcab-symbole-clair.png": "img/logo-hopcab-menthe-symbole.png",
    "img/logo-hopcab-mot-clair.png": "img/logo-hopcab-menthe-mot.png",
    "img/logo-hopcab-clair.png": "img/logo-hopcab-menthe.png"
  };
  var COLOR = { classique: "#f4f3ef", menthe: "#f0fbf5" };
  var NAME = { classique: "Classique", menthe: "Menthe" };
  var theme = "classique";
  try { if (localStorage.getItem(KEY) === "menthe") theme = "menthe"; } catch (e) { /* stockage bloqué : Classique */ }
  root.setAttribute("data-theme", theme);

  function apply(next) {
    theme = next;
    root.setAttribute("data-theme", next);
    var imgs = document.querySelectorAll("img");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var classic = img.getAttribute("data-classic") || img.getAttribute("src");
      var key = classic.replace(/^\//, ""); // la page 404 écrit les adresses depuis la racine (« /img/… »)
      if (!LOGOS[key]) continue;
      img.setAttribute("data-classic", classic);
      img.setAttribute("src", next === "menthe" ? classic.slice(0, classic.length - key.length) + LOGOS[key] : classic);
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", COLOR[next]);
    var btn = document.querySelector(".theme-switch");
    if (btn) {
      var other = next === "menthe" ? "classique" : "menthe";
      btn.setAttribute("data-target", other);
      btn.setAttribute("aria-label", "Thème " + NAME[next] + " affiché. Passer au thème " + NAME[other]);
      btn.lastChild.nodeValue = NAME[other];
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    // Bouton ajouté au menu par ce script : sans JavaScript, pas de bouton inutile.
    var menu = document.querySelector("header.top nav > ul");
    if (menu) {
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-switch";
      btn.title = "Changer le thème du site";
      var dot = document.createElement("span");
      dot.className = "sw";
      dot.setAttribute("aria-hidden", "true");
      btn.appendChild(dot);
      btn.appendChild(document.createTextNode(""));
      btn.addEventListener("click", function () {
        var next = theme === "menthe" ? "classique" : "menthe";
        try { localStorage.setItem(KEY, next); } catch (e) { /* le choix vaut pour cette page */ }
        apply(next);
      });
      li.appendChild(btn);
      var cta = menu.querySelector("a.cta");
      menu.insertBefore(li, cta ? cta.parentNode : null);
    }
    apply(theme);
  });
})();
