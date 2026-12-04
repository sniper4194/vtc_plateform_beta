# vtc_plateform_beta

Plateforme VTC Hopcab (beta) : courses des donneurs d'ordre, comptes chauffeurs et enchères de prix, avec base de données.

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
  - **3 propositions au maximum par chauffeur et par course** (refusées ou enregistrées), pour l'empêcher de deviner le seuil
    par tâtonnement. Un montant trop bas (qui n'est pas une enchère) ne compte pas. Accepter le prix affiché reste toujours possible ;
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

## Back-office

Avec `ADMIN_TOKEN` défini, la page `/gestion` permet, sans ligne de commande, de valider ou suspendre les chauffeurs,
créer et révoquer les clés des donneurs d'ordre, importer un fichier CSV et suivre les courses (attribution, marge) et lire les demandes de contact envoyées depuis les pages Partenaires et Chauffeurs/sociétés.
`/healthz` répond `{"ok":true}` pour la supervision. Sauvegarde manuelle : `npm run backup`.

Mise en ligne sur Hostinger : voir [DEPLOY.md](DEPLOY.md).

## Courses des donneurs d'ordre

Hopcab reçoit les courses de ses donneurs d'ordre et les affiche aux chauffeurs validés dans une **liste**
(triée par heure de départ). Deux façons d'importer, avec le même contrôle des données :

**1. API (envoi automatique).** Créez une clé par donneur d'ordre (affichée une seule fois, à transmettre en privé) :

```bash
npm run partner -- create "Nom du donneur d'ordre"
npm run partner -- list
npm run partner -- revoke "Nom du donneur d'ordre"
```

Envoi d'une course (ou de `{"rides": [...]}`, 100 maximum) :

```
POST /api/partner/rides
Authorization: Bearer <clé>
Content-Type: application/json

{
  "externalId": "CMD-001",
  "pickup": "Gare de Lyon, Paris 12e",
  "destination": "Aéroport Roissy-CDG, Terminal 2",
  "distanceKm": 34,
  "durationMin": 42,
  "passengers": 3,
  "departureAt": "2026-12-31T09:30:00+01:00",
  "clientPriceTtc": 61.30
}
```

- L'import est **idempotent** : le même `externalId` du même donneur d'ordre n'est jamais créé deux fois (statut `duplicate`).
- Réponse : un résultat par course (`created`, `duplicate` ou `invalid` avec la raison). Une course invalide n'empêche pas les autres.
- `departureAt` : date ISO avec fuseau horaire, ou `JJ/MM/AAAA HH:MM` (heure de Paris). Le départ doit être dans le futur.
- `clientPriceTtc` : prix client TTC en euros. C'est la base du calcul (voir « Principe tarifaire »). Il n'est jamais montré aux chauffeurs.
- Annulation (tant que la course n'est pas attribuée) : `POST /api/partner/rides/cancel` avec `{"externalId": "CMD-001"}`.
- Les données des passagers (nom, téléphone) ne sont **pas** importées.

**2. Fichier CSV** (export Excel avec « ; » ou « , »), voir `examples/courses.csv` :

```bash
npm run rides -- import chemin\courses.csv --partner "Nom du donneur d'ordre"
```

Une course sans enchère dont l'heure de départ est dépassée est retirée de la liste automatiquement.

## Lancer

Node **22.13 ou plus** est nécessaire (base SQLite intégrée à Node, aucune autre dépendance). Vérifiez avec `node --version`.

```bash
npm start            # http://localhost:3000, base dans data/hopcab.db
npm test
```

Mode démo (3 courses d'exemple rejouables, comptes validés automatiquement, page de coulisses) :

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
| `BID_MAX_ATTEMPTS` | propositions par chauffeur et par course | `3` |
| `DEMO` | `1` : mode démo | désactivé |
| `AUTO_APPROVE` | `1` : valide les comptes automatiquement | désactivé |
| `COOKIE_SECURE` | `1` : cookie réservé à HTTPS et en-tête HSTS (à activer en ligne) | désactivé |
| `ADMIN_TOKEN` | code d'accès (24 caractères minimum) du back-office `/gestion` | désactivé |
| `TRUST_PROXY` | `1` : derrière le proxy de l'hébergeur (adresse du visiteur lue dans `X-Forwarded-For`) | désactivé |
| `BACKUP_DIR` | dossier des sauvegardes automatiques quotidiennes (7 conservées) | désactivé |

## Structure

- `src/pricing.js` : règles de prix et décision sur une enchère
- `src/auction.js` : attribution d'une course entre plusieurs chauffeurs
- `src/auth.js` : mots de passe, jetons, validation, limite de tentatives
- `src/db.js` : base SQLite et migrations ; `src/repo.js` : accès aux données
- `src/importer.js` et `src/csv.js` : import et contrôle des courses des donneurs d'ordre
- `src/server.js` : démarrage ; `src/app.js` : API et pages ; `src/backup.js` : sauvegardes ; `scripts/` : chauffeurs, donneurs d'ordre, import CSV, sauvegarde
- `public/accueil.html`, `chauffeurs.html`, `partenaires.html`, (+ `site.css`, `site.js`) : site vitrine (`/`, `/chauffeurs` pour chauffeurs et sociétés de VTC, `/partenaires`) ; `public/index.html` : espace chauffeur (`/chauffeur`) ; `public/admin.html` : coulisses (démo uniquement) ; `public/gestion.html` : back-office
- `tests/` : tests du calcul, de l'attribution, des comptes, de la base et de l'API

## État de la beta

Fait : base de données, comptes chauffeurs, attribution entre plusieurs chauffeurs, import des courses (API et CSV), liste de courses, limite de propositions.

Reste à faire :
- paiement et facturation ;
- mise en ligne : HTTPS, nom de domaine, et base MySQL si l'hébergement l'impose (le schéma est en SQL standard,
  seuls `src/db.js` et `src/repo.js` sont à adapter) ;
- réinitialisation du mot de passe et e-mails (aucun e-mail n'est envoyé aujourd'hui) ;
- notifications aux chauffeurs (aujourd'hui, la liste se met à jour toutes les secondes quand l'écran est ouvert).
