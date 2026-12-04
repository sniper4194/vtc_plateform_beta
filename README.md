# vtc_plateform_beta

Plateforme VTC Hopcab (beta) : écran chauffeur avec enchère de prix.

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

## Lancer

```bash
npm start            # http://localhost:3000
npm test
```

Mode démo (course d'exemple rejouable, page de coulisses) et fenêtre d'enchères plus courte :

```bash
# PowerShell
$env:DEMO=1; $env:BID_WINDOW_SEC=20; npm start
```

En mode démo, ouvre plusieurs onglets pour simuler plusieurs chauffeurs (chaque onglet est un chauffeur
différent, ou `http://localhost:3000/?driver=karim`), et `http://localhost:3000/admin` pour voir les
propositions, les marges et le gagnant.

Aucune dépendance : Node 18 ou plus.

## Structure

- `src/pricing.js` : règles de prix et décision sur une enchère
- `src/auction.js` : attribution d'une course entre plusieurs chauffeurs
- `src/server.js` : API (`GET /api/ride`, `POST /api/ride/accept`, `POST /api/ride/bid`) et pages
- `public/index.html` : écran chauffeur
- `public/admin.html` : coulisses (mode démo uniquement)
- `tests/` : tests du calcul et de l'API

## État de la beta

La course d'exemple est en mémoire (une seule, perdue au redémarrage). L'identifiant du chauffeur est
fourni par le navigateur : ce n'est pas une authentification. Il reste à brancher : base de données,
authentification des chauffeurs, import des courses des donneurs d'ordre, limite de tentatives
par course et paiement.
