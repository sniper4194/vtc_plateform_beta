# vtc_plateform_beta

Plateforme VTC Hopcab (beta) : comptes chauffeurs et enchères de prix, avec base de données.

## Principe tarifaire

- Hopcab prend la course chez un donneur d'ordre à un prix client TTC négocié.
- Le chauffeur voit un **prix fixe** : 60 % du prix client HT (TVA 10 %).
- Il **accepte** ce prix, ou il **enchérit** en saisissant un montant plus élevé.
- Le système accepte l'enchère tant que la marge Hopcab reste d'au moins **24 %** du prix client HT
  (objectif : 25 %). Au-dessus, la proposition est refusée, sans contre-offre ni indication sur le seuil.
- Attribution entre plusieurs chauffeurs :
  - le premier chauffeur qui **accepte le prix affiché** obtient la course tout de suite ;
  - une enchère valide est **enregistrée**. La première ouvre une fenêtre (60 s par défaut) ;
    à sa clôture, **la proposition la plus basse gagne** (à prix égal, la plus ancienne) ;
  - un chauffeur n'a qu'une enchère : la nouvelle remplace l'ancienne ;
  - le gagnant touche exactement le prix qu'il a proposé ;
  - les montants des autres chauffeurs ne sont jamais communiqués.
- Le prix client, le seuil et la marge restent **côté serveur** : l'API chauffeur ne les renvoie jamais.

Les règles et les pourcentages sont dans `src/pricing.js` (montants en centimes).

## Comptes chauffeurs

- Inscription (nom, téléphone, numéro de carte VTC, e-mail, mot de passe de 10 caractères minimum), connexion, déconnexion.
- Un nouveau compte est **en attente** : le chauffeur ne voit aucune course tant que Hopcab n'a pas vérifié sa carte VTC.
  En mode démo, les comptes sont validés automatiquement.
- Validation en ligne de commande :

```bash
npm run driver -- list pending
npm run driver -- approve karim@example.com
npm run driver -- suspend karim@example.com
```

- Sécurité : mots de passe hachés (scrypt), jetons de session stockés sous forme d'empreinte, cookie `HttpOnly` +
  `SameSite=Strict`, blocage après 5 échecs de connexion (15 min), JSON et origine contrôlés sur chaque requête qui modifie des données.

## Lancer

Node **22.13 ou plus** est nécessaire (base SQLite intégrée à Node, aucune autre dépendance). Vérifiez avec `node --version`.

```bash
npm start            # http://localhost:3000, base dans data/hopcab.db
npm test
```

Mode démo (course d'exemple rejouable, comptes validés automatiquement, page de coulisses) :

```bash
# PowerShell
$env:DEMO=1; $env:BID_WINDOW_SEC=20; npm start
```

Pour simuler plusieurs chauffeurs, utilisez des navigateurs ou fenêtres de navigation privée différents
(les onglets d'une même fenêtre partagent la session). `http://localhost:3000/admin` affiche les propositions,
les marges et le gagnant.

| Variable | Rôle | Défaut |
|---|---|---|
| `PORT` | port du serveur | `3000` |
| `DB_PATH` | fichier de la base | `data/hopcab.db` |
| `BID_WINDOW_SEC` | durée de la fenêtre d'enchères | `60` |
| `DEMO` | `1` : mode démo | désactivé |
| `AUTO_APPROVE` | `1` : valide les comptes automatiquement | désactivé |
| `COOKIE_SECURE` | `1` : cookie réservé à HTTPS (à activer en ligne) | désactivé |

## Structure

- `src/pricing.js` : règles de prix et décision sur une enchère
- `src/auction.js` : attribution d'une course entre plusieurs chauffeurs
- `src/auth.js` : mots de passe, jetons, validation, limite de tentatives
- `src/db.js` : base SQLite et migrations ; `src/repo.js` : accès aux données
- `src/server.js` : API et pages ; `scripts/driver.js` : validation des chauffeurs
- `public/index.html` : écran chauffeur ; `public/admin.html` : coulisses (démo uniquement)
- `tests/` : tests du calcul, de l'attribution, des comptes, de la base et de l'API

## État de la beta

Fait : base de données, comptes chauffeurs, attribution entre plusieurs chauffeurs.

Reste à faire :
- import des courses des donneurs d'ordre (aujourd'hui une seule course d'exemple, en mode démo) et liste de courses ;
- limite de tentatives d'enchères par course ;
- paiement et facturation ;
- mise en ligne : HTTPS, nom de domaine, et base MySQL si l'hébergement l'impose (le schéma est en SQL standard,
  seuls `src/db.js` et `src/repo.js` sont à adapter) ;
- réinitialisation du mot de passe et e-mails (aucun e-mail n'est envoyé aujourd'hui).
