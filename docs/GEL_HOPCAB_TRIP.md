# Recentrage sur HopCab Trip : inventaire du gel

Spécification : document de l'utilisateur « HOPCAB — Recentrage opérationnel sur HopCab Trip ». Figer n'est pas supprimer :
code, tables, migrations, historiques, journaux et tests restent en place. Un réglage rouvre chaque service.

## Point de retour
- Commit `323ead3` : tests de caractérisation (`apps/api/src/characterization.test.ts` + instantané) qui figent 270 devis,
  les frais d'annulation, la part du chauffeur, les pénalités et les sanctions **avant** le gel. Ils passent à l'identique après.
- Retour arrière complet : mettre tous les réglages `SERVICE_*` à `true` (aucune donnée n'a été modifiée), ou revenir au commit
  précédant le lot 1.

## Réglages (refus par défaut : absent ou autre que `true`/`1` = figé)
| Réglage | Service | Routes fermées par le serveur (503 `SERVICE_TEMPORARILY_DISABLED`) |
|---|---|---|
| `SERVICE_HOPCAB_TRIP_ENABLED` | HopCab Trip (ouvert) | devis, réservation, import et publication des partenaires marqués « Trip » |
| `SERVICE_B2C_ENABLED` | Réservation hors Trip | `public/book/*` (pages et QR), écritures `admin/partners/:id/hosted`, écritures `v1/hotel/*`, `POST v1/quotes` et `POST v1/bookings` des partenaires non Trip, import et publication de leurs courses |
| `SERVICE_MARKETPLACE_ENABLED` | Mise en commun entre sociétés | écritures `company/pool/*` |
| `SERVICE_DRIVER_OPEN_SIGNUP_ENABLED` | Candidature libre | `POST apply` |
| `SERVICE_LOYALTY_ENABLED` | Parrainage | `POST driver/referral`, `POST admin/applications/codes` |
| `SERVICE_CRM_ENABLED` | CRM | écritures `admin/crm/*` |
| `SERVICE_CARBON_ENABLED` | Bilan carbone | `v1/carbon`, `admin/carbon` |
| `SERVICE_PROMOTIONS_ENABLED`, `SERVICE_BIDDING_ENABLED` | aucun module existant | réservés |

Restent ouverts, parce qu'ils servent HopCab Trip ou clôturent des opérations en cours : consultation et annulation des
réservations existantes (tous partenaires), dispatch des courses déjà créées, tour de contrôle, espace société (sauf mise en
commun), traitement par la tour des candidatures déjà reçues, comptabilité (versements et factures restent derrière
`PAYMENT_PROVIDER=none`, `INVOICES_ENABLED=0`, `SELF_BILLING_ENABLED=0`).

Chaque refus est journalisé (`services-figes`, sans corps de requête ni donnée personnelle). Aucun bouton ne change un réglage :
il se modifie dans hPanel (`docker-compose.vps.template.yml` donne Trip ouvert, le reste figé).

## Écrans
- Tour : onglet CRM retiré, « Pages de réservation » et « Bilan carbone » retirés de l'onglet Partenaires, carte **Modules gelés**
  (lecture seule) dans l'onglet Équipe.
- Espace société : onglet « Mise en commun » retiré.
- Pages `/reserver/*`, `/hotel`, `/candidature` : « Service temporairement suspendu ».
- Application chauffeur : carte Parrainage retirée.
- Documentation API (`docs/openapi.yaml`) : `/carbon` retiré, code 503 décrit.

## Tâches de fond
Aucune arrêtée : aucune n'est propre à un service figé. `recruitment.sweep` (anonymisation des candidatures refusées après 180 jours)
est une obligation de données personnelles et continue. Webhooks entrants des paiements conservés (clôture d'opérations).

## Restant (lots suivants)
Source de réservation (`booking_source`), revue de marge avant acceptation (mise en attente, un humain décide), rapprochement
financier, maquette de page d'accueil Trip, sauvegarde vérifiée avant mise en préproduction (action manuelle hPanel).
