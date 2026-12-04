# vtc_plateform_beta

Plateforme VTC Hopcab (beta) : écran chauffeur avec enchère de prix.

## Principe tarifaire

- Hopcab prend la course chez un donneur d'ordre à un prix client TTC négocié.
- Le chauffeur voit un **prix fixe** : 60 % du prix client HT (TVA 10 %).
- Il **accepte** ce prix, ou il **enchérit** en saisissant un montant plus élevé.
- Le système accepte l'enchère tant que la marge Hopcab reste d'au moins **24 %** du prix client HT
  (objectif : 25 %). Au-dessus, la proposition est refusée, sans contre-offre ni indication sur le seuil.
- Si l'enchère est acceptée, le chauffeur touche exactement le prix proposé.
- Le prix client, le seuil et la marge restent **côté serveur** : l'API chauffeur ne les renvoie jamais.

Les règles et les pourcentages sont dans `src/pricing.js` (montants en centimes).

## Lancer

```bash
npm start            # http://localhost:3000
DEMO=1 npm start     # active la course d'exemple rejouable (bouton « Rejouer la démo »)
npm test
```

Aucune dépendance : Node 18 ou plus.

## Structure

- `src/pricing.js` : règles de prix et décision sur une enchère
- `src/server.js` : API (`GET /api/ride`, `POST /api/ride/accept`, `POST /api/ride/bid`) et page chauffeur
- `public/index.html` : écran chauffeur
- `tests/` : tests du calcul et de l'API

## État de la beta

La course d'exemple est en mémoire (une seule, perdue au redémarrage). Il reste à brancher :
base de données, authentification des chauffeurs, import des courses des donneurs d'ordre,
attribution quand plusieurs chauffeurs enchérissent, et paiement.
