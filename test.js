(() => {
  const form = document.getElementById("capacityForm");
  const out = document.getElementById("capacityResult");
  if (!form || !out) return;
  const mail = (subject) => "mailto:contact@hopcab.fr?subject=" + encodeURIComponent(subject);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const missing = [];
    let unanswered = 0;
    form.querySelectorAll("fieldset.q").forEach((q) => {
      const v = form.querySelector('input[name="' + q.dataset.key + '"]:checked');
      if (!v) unanswered += 1;
      else if (v.value === "non") missing.push(q.dataset.label);
    });
    out.hidden = false;
    out.textContent = "";
    const h = document.createElement("h3");
    const p = document.createElement("p");
    out.className = "result";
    if (unanswered) {
      out.classList.add("warn");
      h.textContent = "Il manque des réponses";
      p.textContent = "Répondez aux " + unanswered + " question(s) restante(s) pour voir votre résultat.";
      out.append(h, p);
      return;
    }
    if (missing.length === 0) {
      out.classList.add("ok");
      h.textContent = "Vous remplissez les conditions.";
      p.textContent = "Écrivez-nous votre ville et votre type de véhicule : nous vous recontactons pour la suite (documents, vérification d’identité, ouverture de votre accès).";
      const a = document.createElement("a");
      a.className = "btn primary mt20";
      a.href = mail("Devenir chauffeur HopCab : test de capacité réussi");
      a.textContent = "Devenir chauffeur";
      out.append(h, p, a);
    } else {
      out.classList.add("warn");
      h.textContent = "Il vous manque encore :";
      const ul = document.createElement("ul");
      ul.className = "ticks miss";
      missing.forEach((m) => { const li = document.createElement("li"); li.textContent = m; ul.appendChild(li); });
      p.textContent = "Une fois ces éléments réunis, refaites le test : nous serons ravis de vous accueillir.";
      out.append(h, ul, p);
    }
    out.scrollIntoView({ behavior: "smooth", block: "center" });
  });
})();
