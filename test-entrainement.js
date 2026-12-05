/*
 * Test d'entraînement HopCab (choix de l'utilisateur du 05/12/2026 : « les deux » ; ceci est l'entraînement).
 * Tout se passe dans le navigateur : rien n'est envoyé, rien n'est enregistré, et les réponses sont lisibles dans ce
 * fichier. Ces questions sont DIFFÉRENTES de celles du vrai test de candidature (tiré et noté par le serveur).
 * 25 questions tirées au hasard parmi 36, réponses mélangées, 25 minutes.
 * Contenu rédigé par Claude, à faire relire (code de la route et réglementation VTC à revérifier).
 */
(function () {
  "use strict";
  var MINUTES = 25;
  var COUNTS = { METIER: 6, CODE: 6, ETHIQUE: 6, ANGLAIS: 7 };
  var LABEL = { METIER: "Métier de chauffeur privé", CODE: "Code de la route", ETHIQUE: "Éthique et comportement", ANGLAIS: "Anglais" };
  // a = indice de la bonne réponse ; w = explication montrée à la fin.
  var BANK = [
    { s: "METIER", q: "Qui délivre la carte professionnelle VTC ?", c: ["La mairie", "La préfecture", "La plateforme qui vous fait travailler", "L'URSSAF"], a: 1, w: "La carte professionnelle VTC est délivrée par la préfecture." },
    { s: "METIER", q: "Pour obtenir la carte VTC, il faut notamment réussir :", c: ["Le code de la route une seconde fois", "L'examen VTC organisé par la chambre de métiers et de l'artisanat", "Un test chez un loueur de voitures", "Aucun examen"], a: 1, w: "L'examen VTC est organisé par les chambres de métiers et de l'artisanat (CMA)." },
    { s: "METIER", q: "Depuis combien de temps faut-il avoir le permis B (hors conduite accompagnée) pour exercer comme VTC ?", c: ["6 mois", "1 an", "3 ans", "5 ans"], a: 2, w: "Il faut un permis B depuis au moins 3 ans (2 ans après une conduite accompagnée)." },
    { s: "METIER", q: "Que veut dire « réservation préalable » ?", c: ["Le client paie d'avance", "La course est commandée avant la prise en charge", "Le chauffeur choisit son client dans la rue", "Le client réserve une place de parking"], a: 1, w: "Un VTC ne prend que des courses commandées à l'avance : jamais de client hélé dans la rue." },
    { s: "METIER", q: "Un VTC peut-il attendre des clients sur une station de taxis ?", c: ["Oui, s'il y a de la place", "Non", "Oui, la nuit", "Oui, avec les feux de détresse"], a: 1, w: "Les stations de taxis sont réservées aux taxis." },
    { s: "METIER", q: "À l'aéroport, quel est le bon accueil ?", c: ["Attendre dans la voiture et appeler le client", "Attendre au point convenu avec une pancarte au nom du voyageur", "Klaxonner devant le terminal", "Envoyer un SMS « je suis là » et attendre au parking"], a: 1, w: "Le chauffeur attend au point de rendez-vous convenu, pancarte au nom du voyageur." },
    { s: "METIER", q: "Votre voiture est sale après une course sous la pluie ; la suivante est dans 30 minutes. Vous :", c: ["Laissez comme ça", "Nettoyez l'essentiel (tapis, sièges, vitres) avant la course", "Ouvrez les fenêtres", "Prévenez le client que c'est sale"], a: 1, w: "Un véhicule propre fait partie du service." },
    { s: "METIER", q: "Le voyageur demande à quelle heure il arrivera. Vous :", c: ["Annoncez l'heure la plus optimiste", "Donnez une estimation honnête selon la circulation", "Dites que vous ne savez pas", "Répondez « ça dépend de vous »"], a: 1, w: "Une estimation honnête évite les mauvaises surprises." },
    { s: "METIER", q: "Le voyageur a une valise lourde. Vous :", c: ["Le laissez se débrouiller", "Proposez de la charger vous-même dans le coffre", "Demandez un supplément", "La mettez sur la banquette arrière"], a: 1, w: "Charger les bagages fait partie de l'accueil." },

    { s: "CODE", q: "En agglomération, sauf indication contraire, la vitesse maximale est :", c: ["30 km/h", "50 km/h", "70 km/h", "80 km/h"], a: 1, w: "50 km/h en agglomération, sauf panneau (de plus en plus de villes sont à 30 km/h)." },
    { s: "CODE", q: "Sur autoroute, par temps sec (permis définitif), la vitesse maximale est :", c: ["110 km/h", "120 km/h", "130 km/h", "150 km/h"], a: 2, w: "130 km/h par temps sec, 110 km/h par temps de pluie." },
    { s: "CODE", q: "Sur une route à deux fois deux voies séparées par un terre-plein, par temps sec :", c: ["90 km/h", "100 km/h", "110 km/h", "130 km/h"], a: 2, w: "110 km/h (100 km/h par temps de pluie)." },
    { s: "CODE", q: "Au panneau STOP, vous devez :", c: ["Ralentir et passer si personne ne vient", "Marquer un arrêt complet puis céder le passage", "Klaxonner", "Vous arrêter seulement s'il y a un véhicule"], a: 1, w: "L'arrêt est obligatoire au STOP, même sans circulation." },
    { s: "CODE", q: "Le gilet de sécurité et le triangle de présignalisation :", c: ["Sont facultatifs", "Doivent être tous les deux à bord", "Seul le gilet est obligatoire", "Seulement sur autoroute"], a: 1, w: "Gilet et triangle sont obligatoires dans le véhicule." },
    { s: "CODE", q: "Un feu rouge clignotant à un passage à niveau signifie :", c: ["Passer prudemment", "Arrêt absolu : interdiction de passer", "Ralentir", "Le feu est en panne"], a: 1, w: "Le feu rouge clignotant impose l'arrêt." },
    { s: "CODE", q: "Après un dépassement, vous vous rabattez :", c: ["Dès que votre avant dépasse le véhicule", "Quand vous voyez le véhicule dépassé dans le rétroviseur intérieur", "Le plus vite possible", "Quand le conducteur dépassé vous fait signe"], a: 1, w: "On se rabat quand le véhicule dépassé est visible dans le rétroviseur intérieur." },
    { s: "CODE", q: "Le taux d'alcool maximal pour un conducteur en permis probatoire est :", c: ["0 g/l", "0,2 g/l de sang", "0,5 g/l de sang", "0,8 g/l de sang"], a: 1, w: "0,2 g/l en permis probatoire (0,5 g/l en permis définitif)." },
    { s: "CODE", q: "Un GPS fixé sur un support et servant à la conduite :", c: ["Est interdit", "Est autorisé", "Est autorisé seulement la nuit", "Doit être tenu par le passager"], a: 1, w: "Un écran d'aide à la conduite fixé est autorisé ; on le règle à l'arrêt." },

    { s: "ETHIQUE", q: "Le client vous demande de l'attendre 10 minutes en double file devant son hôtel. Vous :", c: ["Restez en double file", "Trouvez une place autorisée à proximité et dites-lui où vous êtes", "Partez", "Montez sur le trottoir"], a: 1, w: "On reste dans la règle et on informe le client." },
    { s: "ETHIQUE", q: "Le client a oublié des documents sur la banquette. Vous :", c: ["Les lisez pour trouver son nom", "Le signalez tout de suite dans l'application, sans les lire", "Les jetez", "Les gardez une semaine"], a: 1, w: "Objet oublié : on signale, on ne fouille pas." },
    { s: "ETHIQUE", q: "Le client vous demande votre numéro personnel. Vous :", c: ["Le donnez", "Refusez poliment : il vous joint par HopCab", "Donnez celui d'un ami", "Lui demandez le sien"], a: 1, w: "Le contact passe par HopCab : c'est votre protection et celle du client." },
    { s: "ETHIQUE", q: "Au téléphone, le client parle d'un projet confidentiel d'entreprise. Vous :", c: ["En parlez au dîner", "N'en parlez jamais", "Prévenez la presse", "Posez des questions"], a: 1, w: "Discrétion : ce qui se dit dans la voiture reste dans la voiture." },
    { s: "ETHIQUE", q: "Un voyageur en fauteuil roulant pliable vous demande de l'aide. Vous :", c: ["Refusez, ce n'est pas votre métier", "L'aidez comme il le souhaite et rangez le fauteuil avec soin", "Lui demandez de prendre un taxi adapté", "Demandez un supplément"], a: 1, w: "On aide, en demandant à la personne comment elle préfère être aidée." },
    { s: "ETHIQUE", q: "Un accident bloque la route : vous serez en retard. Vous :", c: ["Ne dites rien", "Prévenez le client et l'équipe avec une nouvelle heure estimée", "Annulez", "Roulez sur la bande d'arrêt d'urgence"], a: 1, w: "Ponctualité, c'est aussi prévenir tôt quand on ne peut pas être à l'heure." },
    { s: "ETHIQUE", q: "Une course risque de vous mettre en retard pour un engagement personnel. Vous :", c: ["L'acceptez et roulez vite", "Ne l'acceptez pas", "L'acceptez et la rendez au dernier moment", "L'acceptez et faites attendre le client"], a: 1, w: "Accepter, c'est s'engager : on n'accepte que ce qu'on peut tenir." },
    { s: "ETHIQUE", q: "Un client vous tend un pourboire. Vous :", c: ["Le refusez sèchement", "L'acceptez poliment, sans jamais le réclamer", "En demandez plus", "Le mettez sur la note"], a: 1, w: "Un pourboire offert peut être accepté ; il ne se réclame jamais." },
    { s: "ETHIQUE", q: "Un client tient des propos blessants sur une communauté. Vous :", c: ["Lui répondez vivement", "Restez calme, n'entrez pas dans le débat et signalez s'il le faut", "L'approuvez pour avoir une bonne note", "Arrêtez la voiture sur l'autoroute"], a: 1, w: "Calme et neutralité ; l'équipe est là si la situation dégénère." },

    { s: "ANGLAIS", q: "« Welcome to Paris! Did you have a good flight? » signifie :", c: ["Bienvenue à Paris ! Avez-vous fait bon vol ?", "Bienvenue ! Avez-vous réservé un vol ?", "Bienvenue ! Où est votre vol ?", "Bienvenue ! Votre vol est-il retardé ?"], a: 0, w: "« Did you have a good flight? » = avez-vous fait bon vol ?" },
    { s: "ANGLAIS", q: "« Where would you like to go? » signifie :", c: ["D'où venez-vous ?", "Où souhaitez-vous aller ?", "Où est votre hôtel ?", "Voulez-vous partir ?"], a: 1, w: "« Would you like » = souhaiteriez-vous." },
    { s: "ANGLAIS", q: "Complétez : « How ___ bags do you have? »", c: ["much", "many", "more", "lot"], a: 1, w: "« Bags » est dénombrable : how many." },
    { s: "ANGLAIS", q: "« The traffic is heavy. » signifie :", c: ["La voiture est lourde", "La circulation est dense", "Le trajet est long", "La route est fermée"], a: 1, w: "Heavy traffic = circulation dense." },
    { s: "ANGLAIS", q: "Complétez : « Tomorrow I ___ you at the arrivals hall. »", c: ["meet", "will meet", "met", "meeting"], a: 1, w: "Futur : will meet." },
    { s: "ANGLAIS", q: "Le client demande : « Can I pay by card? » Vous répondez :", c: ["Of course, here is the card machine.", "Yes, I can card.", "No, I am pay.", "Card is good yesterday."], a: 0, w: "« Of course, here is the card machine. » (si vous avez un terminal)." },
    { s: "ANGLAIS", q: "Complétez : « There are roadworks, so it ___ take longer. »", c: ["might", "must to", "can to", "should to"], a: 0, w: "Might = cela pourrait (possibilité)." },
    { s: "ANGLAIS", q: "Quelle phrase est la plus polie pour faire patienter le client ?", c: ["Wait here.", "Would you mind waiting here for a moment?", "You wait now.", "Stay!"], a: 1, w: "« Would you mind … » est la tournure polie." },
    { s: "ANGLAIS", q: "Complétez : « If I ___ the address, I would drive you there. »", c: ["know", "knew", "will know", "known"], a: 1, w: "Conditionnel (2e type) : if + prétérit (knew), would + verbe." },
  ];

  function rnd(n) {
    if (window.crypto && window.crypto.getRandomValues) { var b = new Uint32Array(1); window.crypto.getRandomValues(b); return b[0] % n; }
    return Math.floor(Math.random() * n);
  }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = rnd(i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function draw() {
    var out = [];
    Object.keys(COUNTS).forEach(function (s) {
      shuffle(BANK.filter(function (x) { return x.s === s; })).slice(0, COUNTS[s]).forEach(function (x) {
        var order = shuffle(x.c.map(function (_, i) { return i; }));
        out.push({ s: s, q: x.q, c: order.map(function (i) { return x.c[i]; }), a: order.indexOf(x.a), w: x.w });
      });
    });
    return out;
  }
  function clock(sec) { sec = Math.max(0, Math.floor(sec)); return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0"); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  var root = document.getElementById("quiz");
  if (!root) return;
  var items = [], answers = {}, cur = 0, end = 0, timer = null;

  function intro() {
    root.textContent = "";
    var card = el("div", "card quiz-card");
    card.appendChild(el("h3", null, "25 questions, 25 minutes"));
    var ul = el("ul", "quiz-parts");
    Object.keys(COUNTS).forEach(function (s) { var li = el("li"); li.appendChild(el("b", null, LABEL[s])); li.appendChild(el("span", null, COUNTS[s] + " questions")); ul.appendChild(li); });
    card.appendChild(ul);
    card.appendChild(el("p", null, "Entraînement libre : rien n'est envoyé ni enregistré. Les questions changent à chaque essai et ne sont pas celles du vrai test de candidature. Les bonnes réponses s'affichent à la fin."));
    var b = el("button", "btn primary", "Commencer l'entraînement");
    b.type = "button";
    b.addEventListener("click", start);
    card.appendChild(b);
    root.appendChild(card);
  }

  function start() {
    items = draw(); answers = {}; cur = 0; end = Date.now() + MINUTES * 60000;
    clearInterval(timer);
    timer = setInterval(function () { var left = (end - Date.now()) / 1000; var t = document.getElementById("quiz-clock"); if (t) t.textContent = clock(left); if (left <= 0) { clearInterval(timer); result(true); } }, 1000);
    show();
  }

  function show() {
    root.textContent = "";
    var bar = el("div", "quiz-bar");
    bar.appendChild(el("span", null, "Question " + (cur + 1) + " / " + items.length));
    var c = el("b", null, clock((end - Date.now()) / 1000)); c.id = "quiz-clock"; bar.appendChild(c);
    bar.appendChild(el("span", null, Object.keys(answers).length + " répondue(s)"));
    root.appendChild(bar);
    var it = items[cur];
    var card = el("div", "card quiz-card");
    card.appendChild(el("p", "kicker", LABEL[it.s]));
    var q = el("p", "quiz-q", it.q); q.id = "quiz-q"; card.appendChild(q);
    var group = el("div"); group.setAttribute("role", "radiogroup"); group.setAttribute("aria-labelledby", "quiz-q");
    it.c.forEach(function (txt, i) {
      var lab = el("label", "quiz-choice" + (answers[cur] === i ? " on" : ""));
      var inp = document.createElement("input"); inp.type = "radio"; inp.name = "q" + cur; inp.checked = answers[cur] === i;
      inp.addEventListener("change", function () { answers[cur] = i; show(); });
      lab.appendChild(inp); lab.appendChild(el("span", null, txt)); group.appendChild(lab);
    });
    card.appendChild(group);
    var nav = el("div", "quiz-nav");
    var prev = el("button", "btn", "← Précédente"); prev.type = "button"; prev.disabled = cur === 0; prev.addEventListener("click", function () { cur--; show(); });
    var next = el("button", "btn primary", cur < items.length - 1 ? "Suivante →" : "Voir mon résultat"); next.type = "button";
    next.addEventListener("click", function () { if (cur < items.length - 1) { cur++; show(); } else { result(false); } });
    nav.appendChild(prev); nav.appendChild(next); card.appendChild(nav);
    root.appendChild(card);
    var grid = el("div", "quiz-grid");
    items.forEach(function (_, i) {
      var b = el("button", (answers[i] !== undefined ? "on" : "") + (i === cur ? " here" : ""), String(i + 1)); b.type = "button";
      b.setAttribute("aria-label", "Question " + (i + 1));
      b.addEventListener("click", function () { cur = i; show(); }); grid.appendChild(b);
    });
    root.appendChild(grid);
    var stop = el("button", "btn", "Terminer maintenant"); stop.type = "button";
    stop.addEventListener("click", function () { if (window.confirm("Terminer et voir le résultat ? Les questions sans réponse comptent faux.")) result(false); });
    var p = el("p", "tc mt20"); p.appendChild(stop); root.appendChild(p);
  }

  function result(timeUp) {
    clearInterval(timer);
    root.textContent = "";
    var per = {}, ok = 0;
    items.forEach(function (it, i) { per[it.s] = per[it.s] || { ok: 0, n: 0 }; per[it.s].n++; if (answers[i] === it.a) { per[it.s].ok++; ok++; } });
    var card = el("div", "card quiz-card");
    card.appendChild(el("h3", null, (timeUp ? "Temps écoulé. " : "") + "Résultat : " + ok + " / " + items.length + " (" + Math.round(ok * 100 / items.length) + " %)"));
    var ul = el("ul", "quiz-parts");
    Object.keys(per).forEach(function (s) { var li = el("li"); li.appendChild(el("b", null, LABEL[s])); li.appendChild(el("span", null, per[s].ok + " / " + per[s].n)); ul.appendChild(li); });
    card.appendChild(ul);
    card.appendChild(el("p", "note", "Entraînement seulement : ce résultat n'est ni envoyé ni enregistré, et ne compte pas pour la candidature."));
    var again = el("button", "btn primary", "Recommencer avec d'autres questions"); again.type = "button"; again.addEventListener("click", start);
    card.appendChild(again);
    root.appendChild(card);
    var corr = el("div", "card quiz-card mt20");
    corr.appendChild(el("h3", null, "Les corrections"));
    items.forEach(function (it, i) {
      var good = answers[i] === it.a;
      var d = el("div", "quiz-corr " + (good ? "good" : "bad"));
      d.appendChild(el("p", "quiz-corr-q", (i + 1) + ". " + it.q));
      d.appendChild(el("p", null, (good ? "✓ " : "✗ ") + "Bonne réponse : " + it.c[it.a] + (good || answers[i] === undefined ? "" : " (vous : " + it.c[answers[i]] + ")") + (answers[i] === undefined ? " (sans réponse)" : "")));
      d.appendChild(el("p", "note", it.w));
      corr.appendChild(d);
    });
    root.appendChild(corr);
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  intro();
})();
