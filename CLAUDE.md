# CliCab : instructions pour Claude

Socle de transferts VTC à prix fixe et cible hybride B2B2C, B2B et B2C. Voir `docs/VISION_STRATEGIQUE.md` et `docs/REGLES_METIER.md`. Phase pilote, **pas encore en ligne** (le VPS est vide). Détails : `README.md`, `docs/`.

## Comment travailler avec l'utilisateur
- **Répondre en français.** Phrases simples : l'utilisateur est chauffeur VTC expérimenté, pas développeur.
- **Dire ce qui est vérifié et ce qui ne l'est pas**, sans enrober. Ne jamais inventer de chiffres, de statistiques ni de conformité légale. Je ne suis pas juriste : les textes juridiques sont des modèles à faire valider.
- **Ne pas décider à sa place** des valeurs métier (prix, commissions, seuils). Proposer, marquer « à confirmer », et le dire.
- **Ne pas changer le design sans demander.** L'identité est celle de l'application : style affiche rétro (voir « Design »).
- Transparence envers les chauffeurs. Pas de plagiat des concurrents (ni textes, ni visuels, ni slogans). Exemples : prénoms et noms **variés** (pas seulement maghrébins).
- Commits et envois sur la branche de travail **`claude/optimistic-maxwell-sagq8e`**. Pas de pull request ni de fusion vers `main` sans demande explicite.
- **Circuit de mise à jour (choix de l'utilisateur)** : branche de travail → `staging/clicab` (essai sur `api-test`, `admin-test`, `suivi-test.clicab.fr`, projet hPanel `clicab-staging`) → validation par l'utilisateur → mise à jour du serveur réel « à froid ». Le serveur réel (`clicab`) est figé sur une version précise (étiquette = SHA du commit) : un envoi ne le modifie pas. Ne jamais toucher au projet `clicab` sans accord.
- Les secrets (mots de passe, jetons, clés d'API) ne vont jamais dans le dépôt ni dans la conversation : l'utilisateur les saisit dans hPanel / GitHub.

## Carte du dépôt (monorepo pnpm)
| Dossier | Rôle |
|---|---|
| `apps/api` | NestJS 10 + Prisma 5 + PostgreSQL (tout le métier) |
| `apps/driver-app` | Application chauffeur, Expo SDK 52 / React Native 0.76 (aussi en web) |
| `apps/backoffice` | Tour de contrôle et espace société, Next.js 15 (port 3001) |
| `apps/web-booking` | Page de suivi voyageur, formulaire de candidature, pages de réservation clé en main `/reserver/{partenaire}` et espace hôtel `/hotel`, Next.js 15 (port 3002) |
| `apps/site` | Site vitrine **statique** (clicab.fr), généré, hébergé chez Hostinger |
| `packages/pricing`, `packages/shared` | Moteur de prix, types partagés (à construire avant l'API : `pnpm setup:build`) |
| `infra/` | Docker Compose, Caddy, sauvegardes, `docker-compose.vps.yml` (généré par `make-vps-compose.mjs`) |
| `scripts/` | `demo.mjs` (démo locale), `golive.mjs` (essai réel), `setup-env.mjs` |
| `docs/` | Cahier des charges, déploiement, mise en ligne, recrutement, OpenAPI, politiques |
| `marketing/` | Visuels et plan de campagne (`node marketing/generate.cjs`) |

## Commandes
```bash
pnpm install
pnpm setup:env && pnpm setup:build   # fichiers .env, paquets partagés, client Prisma
pnpm demo                            # tout en local : API 3000, app web 8081, back-office 3001, suivi 3002
pnpm test | pnpm typecheck | pnpm build
pnpm -F @vtc/api test                # tests de l'API (base PostgreSQL « vtc_test » requise)
pnpm -F @vtc/api exec prisma migrate deploy
```
Démo : chauffeur `06 00 00 00 01` code `000000` ; admin `demo@clicab.local` / `Bureau-Soleil-2026!`.

## Avant de dire « c'est fait »
1. `pnpm -F @vtc/api test`, `pnpm -F @vtc/driver-app test`, `pnpm -F @vtc/web-booking test`, `pnpm -r typecheck` : tous verts.
2. **Chaîner avec `&&`, jamais `;`** : ne pas commiter après un test en échec. **Attention aux tubes** : `pnpm test | grep …` renvoie le code de `grep`, pas celui des tests ; commencer par `set -o pipefail` (un commit a été fait par erreur avec un test rouge).
3. **Après chaque envoi, vérifier la CI GitHub** (workflow « CI » et « APK chauffeur ») et corriger si elle est rouge. Une CI rouge est restée inaperçue pendant des heures.
4. Un changement d'interface se vérifie dans un vrai navigateur (Playwright) avec le vrai serveur, pas seulement par typecheck.
5. L'utilisateur est sous **Windows** : ce qui marche sous Linux peut casser là-bas. Dire explicitement ce qui n'a pas été essayé sur son environnement.
6. Toute erreur annoncée comme corrigée doit l'être par une cause **démontrée**, pas supposée (une hypothèse fausse sur la carte Google a été livrée puis annulée).

## Pièges connus
- **PostgreSQL du bac à sable s'arrête** : `pg_ctlcluster 16 main start`, puis exporter `DATABASE_URL`. Une série de tests soudain tous en échec = base arrêtée.
- **React 19 (Next) et React 18 (Expo)** cohabitent : l'app chauffeur importe ses types React explicitement (`import type { ReactNode } from "react"`) et fixe `typeRoots`. Ne pas utiliser `React.ReactNode` global.
- **Pas de hooks fournis par les modules Expo** (ex. `useCameraPermissions`) : sous Windows + pnpm ils chargent une seconde copie de React et plantent (`reading 'useRef'`). Utiliser les fonctions directes (`Camera.requestCameraPermissionsAsync`).
- **Ordre des contrôleurs Nest** : `driver/rides/:id/proofs` doit être enregistré avant la route générique `driver/rides/:id/:action`.
- Une table sans clé étrangère vers `Ride`/`Driver` n'est pas vidée par `TRUNCATE … CASCADE` des tests : relier les tables ou les ajouter à la liste.
- Les tests qui simulent un filtre ou un service doivent **restaurer** la simulation (`mockRestore`), sinon la suite suivante se bloque.
- Corps de requête limité à 1 Mo (photos : 650 Ko décodés au plus). `prisma generate` avant `pnpm -r build`.
- **hPanel ne construit pas d'images** (« No such image ») : la CI publie `ghcr.io/sniper4194/clicab-{api,backoffice,suivi}:pilote` (paquets publics) ; le VPS les télécharge. Aucune tabulation dans le fichier VPS.
- `docker-compose.vps.yml` est **généré** : modifier `docker-compose.vps.template.yml` puis `node infra/make-vps-compose.mjs`.
- Site statique : `.htaccess` (Apache/LiteSpeed) sans redirection HTTPS (Hostinger la gère) ; HSTS à passer de 1 jour à 1 an une fois vérifié.

## Conventions
- TypeScript strict. Validation des entrées avec `zod`. Un test à côté du code (`*.test.ts`). Migrations Prisma datées (`apps/api/prisma/migrations`).
- Textes affichés à l'utilisateur en français. Les commentaires expliquent le **pourquoi**.
- **Données personnelles minimales** : on ne conserve ni le relevé de permis (RII), ni le nombre de points, ni le casier judiciaire ; seulement le résultat du contrôle. Candidatures refusées anonymisées après 180 jours.
- Aucune décision automatique sur une personne : l'outil liste, un humain décide.
- Seuils et montants métier : **variables d'environnement** avec valeur par défaut (voir `.env.example`), jamais en dur sans option.

## Design (à respecter)
Deux thèmes au choix de chaque utilisateur, partout (app chauffeur, tour de contrôle, espace société, pages voyageur/candidature/réservation) : **Original** et **Classique** (sobre, polices système). Par défaut : Classique pour la tour de contrôle (choix de l'utilisateur), Original ailleurs. Choix mémorisé sur l'appareil (`theme_style` dans l'app, `clicab-theme` sur le web).
Original = style affiche rétro : ciel `#8fd0f5`, crème `#f5eedd`, bleu nuit `#0b2a4a`, encre `#14172b`, jaune `#f7b30a`, rouge `#ee2a14`. Polices Rozha One, Alfa Slab One, Anton, Kaushan Script. Dans l'app chauffeur, couleurs retouchées validées par l'utilisateur : ciel `#96d3ed`, encre `#19172a`, rouge `#dc2626`, jaune `#ffbc00`, crème `#f4efdc`. Cartes crème, bord encre de 3 px, ombre portée dure, pastilles. Nom de marque : **CliCab** (pas « ClicCab » ni « Étoile »). La disponibilité de la marque n'est pas vérifiée.

## Valeurs métier choisies par Claude, à faire confirmer
Van : coefficient 1,7, forfaits 95 € (CDG) et 85 € (Orly), commission réduite de 5 points (15 %) **en B2B seulement**. Canaux (décisions du fondateur, documents de stratégie de nov. 2026) : `Partner.channel` B2C = commission fixe 20 % (`B2C_COMMISSION_PERCENT`) pour toutes les catégories, Van compris, sans échelle de prix chauffeur ; B2B = contrat versionné et daté (`PartnerContract` : grille prix client / prix chauffeur par trajet de zone à zone, sinon commission et multiplicateur du contrat ou du partenaire) ; taux et contrat conservés sur chaque course ; contribution = ventes − chauffeurs − coûts variables (`VARIABLE_COST_*_CENTS`, 0 par défaut, choix de l'utilisateur) ; tableau « Contribution par canal » (onglet Partenaires, administrateurs) ; alerte « course déficitaire » (onglet Alertes, motif obligatoire pour la marquer vue). Base HT/TTC et TVA non traitées (à valider avec l'expert-comptable). Non fait : attente, péages, parking, majorations dans le prix. Prime électrique : 3 % du prix client (`ECO_BONUS_PERCENT`), prélevée sur la commission. Recrutement : 8 points de permis, français 60/100, anglais B1, éthique 70/100, codes de parrainage 3 par chauffeur. Planning : 10 h de mission maximum sur 24 h, retour à 3 km et 2 h, point de rendez-vous à 500 m. Garantie : alerte « à risque » 3 h avant la prise en charge sans chauffeur (`GUARANTEE_ALERT_MIN`). Échange de missions sans pénalité jusqu'à 48 h avant (`SWAP_MIN_HOURS`). Objet oublié signalable 7 jours (`LOST_ITEM_DAYS`) ; frais de restitution non définis. Prime de parrainage 1 € sur les 10 premières courses du filleul, **désactivée** (`REFERRAL_REWARD_ENABLED`) jusqu'à validation juridique. Mise en commun entre sociétés : jusqu'à 24 h avant, part reversée 0 % (`POOL_MIN_HOURS`, `POOL_SHARE_PERCENT`). Page de réservation clé en main : trajets entre l'adresse du partenaire et une liste d'aéroports et de gares (`HUBS` dans `apps/api/src/hosted.ts`, coordonnées approximatives **à vérifier**), code d'accès recommandé. Bilan carbone : aucun facteur par défaut (`CARBON_FACTOR_*`, à relever dans la Base Empreinte ADEME). Barème de pénalités provisoire. Revenu minimal 9 € net par course (source Service-Public, à revérifier). Badge d'accès aéroport (`AIRPORT_BADGE`, justifié par la facture de parking ADP, validé par un humain) : sans lui, pas de prise en charge dont l'adresse de départ contient « aéroport » ni dans les zones CDG, Orly, Beauvais (`AIRPORT_BADGE_ZONES`) ; aller vers l'aéroport reste libre et le chauffeur reste en ligne pour le reste (`AIRPORT_BADGE_ENABLED=0` désactive) (demande de l'utilisateur ; base légale non vérifiée ; date de fin non exigée, à confirmer). Paiement à bord par carte (`Ride.payOnBoard`, choisi par le partenaire via l'API ou par le voyageur sur la page de réservation) : course proposée seulement aux chauffeurs ayant déclaré un terminal (`Driver.cardTerminal`, simple déclaration, facultatif) ; carte uniquement ; CliCab retiendra sa commission sur le chiffre d'affaires du chauffeur (retenue automatique à construire avec l'étape 4 « paiement »). Fin de course payée à bord : le chauffeur doit répondre « encaissé » ou « problème de paiement » (motif : carte refusée, refus, terminal en panne, autre) ; un impayé crée une alerte dans l'onglet Alertes jusqu'à ce que la tour le marque traité (motif obligatoire) ; état visible par la tour et le donneur d'ordre (espace hôtel, relevé). Équipements (terminal, siège enfant, rehausseur, fauteuil roulant pliable dans le coffre, animal) : déclarés par le chauffeur dans « Cap », sans vérification humaine (à confirmer). Véhicule adapté TPMR (besoin `TPMR`, le passager reste dans son fauteuil) : déclaré par le chauffeur, courses TPMR seulement après validation par la tour (onglet Chauffeurs, `Vehicle.tpmrVerifiedAt`) ; retiré par le chauffeur = validation à refaire. CliCab Women (besoin `WOMEN_DRIVER`, couleur violette) : option « conductrice demandée » sur toute réservation ; la conductrice se déclare dans « Cap », la tour valide après contrôle de la pièce d'identité (`Driver.womanVerifiedAt`) ; sans conductrice disponible, alerte habituelle « à risque » et la tour décide ; **cadre légal (discrimination) à faire valider avant lancement**. Import CSV de courses (onglet « Import » de la tour, `apps/api/src/ride-import.ts`) : formats des plateformes (Transferz, Mozio, Talixo…) **non documentés publiquement**, correspondance des colonnes devinée puis corrigée par le dispatcheur et mémorisée par donneur d'ordre ; courses en attente hors Radar, publiées une par une par un humain ; prix du fichier s'il existe (commission du partenaire appliquée), sinon grille CliCab (à confirmer) ; adresses : aéroports/gares reconnus, sinon Base Adresse Nationale (`GEOCODER`) ; ligne écartée = données du voyageur effacées. Gammes CliCab des partenaires (`Partner.range`, choisie dans l'onglet Partenaires) : CliCab Hôtel (hôtels, restaurants) jaune, CliCab Dépannage (garages, assurances) rouge, CliCab Association vert, CliCab Care (établissements de santé) bleu ; sans gamme = autres donneurs d'ordre ; seulement étiquette, couleur et filtre au tableau (ni prix ni commission). Supprimer un partenaire (onglet Partenaires) : sans réservation, effacé avec ses clés et devis ; avec réservations, désactivé (clés refusées, historique gardé), réactivable. Espace de commande adapté à la gamme (même adresse `/hotel`, `apps/api/src/partner-ranges.ts`) : Hôtel = trajets hôtel ↔ aéroports/gares, chambre ; Dépannage = adresses libres (BAN), « dès que possible » (`ASAP_LEAD_MIN`, 20 min, à confirmer), n° de dossier, immatriculation du véhicule en panne ; Association = adresses libres, aller-retour (champs propres à définir avec l'utilisateur) ; Care = adresses libres, aller-retour, accompagnants, service/étage, aide à la marche, **aucune donnée médicale**, hors transport sanitaire remboursé (à faire valider). Consignes de la gamme affichées au chauffeur (offre et mission) et au dispatcheur. Espace hôtel (`/hotel`, `apps/api/src/hotel-portal.ts`) : la réception commande pour ses clients avec la clé d'API du partenaire (choix de l'utilisateur), trajets hôtel ↔ aéroports et gares (adresse saisie dans « Pages de réservation »), paiement par l'hôtel (relevé mensuel indicatif, pas une facture) ou carte à bord, SMS de suivi au client, annulation au barème provisoire.

Radar du chauffeur (choix de l'utilisateur) : « Immédiat » = course sans chauffeur à moins de 30 min du rendez-vous (`IMMEDIATE_WINDOW_MIN`), qui sonne une fois chez tous les chauffeurs en ligne qui peuvent la faire ; « À attribuer » = toutes les autres courses sans chauffeur que CE chauffeur peut faire (même règle que le dispatch : `DispatchService.eligibleDrivers`), visibles même hors ligne, « Je prends » avec les mêmes contrôles (`claim`) ; Agenda inchangé.

CliCab Shield (document 04, `apps/api/src/shield.ts`) : accusés de réception (offre affichée dans le Radar = `DispatchOffer.seenAt` ; mission vue = `Ride.driverAckAt`, immédiat si le chauffeur l'a prise lui-même, sinon à l'affichage de l'Agenda) ; SMS de secours (mission attribuée jamais vue 90 min avant ; course immédiate sans chauffeur 3 min après l'alerte, aux 5 chauffeurs en ligne les plus proches), une fois ; alertes tour « mission pas encore vue » (45 min) et « chauffeur pas en route » (15 min) ; délais `SHIELD_*` choisis par Claude, à confirmer ; aucune sanction automatique.

CliCab Intent (document 04, `apps/api/src/intent.ts`, carte « Mes préférences » dans Cap) : horaires, zone de fin de journée, types préférés (aéroport, gare, ville), objectif du jour, déclarés volontairement et effaçables (`DriverIntent`) ; le Radar marque « ★ Pour vous » avec la raison et affiche l'objectif ; rien n'est caché, le dispatch n'en tient pas compte, aucune sanction. Non faits (document 04) : Loop au-delà des « missions de retour », Predict, Connect. Les dépôts suivent `AGENTS.md` et `SECURITY.md` (ajoutés par l'utilisateur) : compte rendu de sécurité après chaque modification.

## Jamais essayé en réel
SMS (Twilio, OVHcloud, Infobip), routage OSRM, suivi de vol, partage de position en arrière-plan (`apps/driver-app/src/liveLocation.ts`, autorisation « Toujours », notification permanente ; Google Play demandera une justification), déploiement complet sur le VPS, photo-preuve sur un vrai téléphone avec GPS, restauration d'une sauvegarde sur le VPS. Notifications push (Firebase, `apps/api/src/push.ts` ; clé du compte de service choisie par l'utilisateur dans la tour, onglet Équipe, administrateur nominatif, vérifiée auprès de Google, rangée chiffrée dans `AppSecret` avec une clé dérivée de `TOKEN_SECRET` : hPanel limite une variable à 256 caractères ; `FCM_SERVICE_ACCOUNT` reste possible et prioritaire ; secret GitHub `GOOGLE_SERVICES_JSON` pour l'APK ; offres du dispatch et messages au chauffeur ; jeton effacé à la déconnexion, à la révocation par la tour, ou quand Firebase le déclare inconnu). **Non implémenté** : envoi de documents depuis l'application, paiement et versements (Stripe), factures sociétés, comptes multiples par société, pagination des listes.

## Suivi en direct et correction d'étape
Position en direct (dernière position seulement, pas d'historique) : carte « Carte » de la tour (`GET /admin/live`) et page de suivi voyageur pendant en route / sur place / à bord si récente (`LIVE_POSITION_MAX_AGE_SEC`, 180 s). Fond de carte OpenStreetMap (attribution obligatoire, usage modéré ; `NEXT_PUBLIC_MAP_TILES` pour changer). Correction d'étape par la tour (glisser-déposer ou bouton) vers toute étape antérieure sauf « à attribuer », motif obligatoire, message au chauffeur, webhook `ride.status_corrected`.

## En attente de décision
Incitations chauffeurs (sans système de points, abandonné pour ressemblance avec LeCab) : prix qui monte (existant), prime « course boudée » (montant et délai à fixer), packs aller + retour, liste des courses boudées à la tour de contrôle. **Rien à faire avant que l'utilisateur relance.**

## Feuille de route (ordre fixé par l'utilisateur)
1. Mise en ligne et essai réel : code prêt (`docs/MISE_EN_LIGNE.md`, `scripts/golive.mjs`) ; **attend** jeton GitHub, compte SMS, canal d'alerte, lancement dans hPanel. 2. Notifications push : code fait, à essayer sur un vrai téléphone (projet Firebase de l'utilisateur). 3. Envoi des documents depuis l'application. 4. Paiement, versements, facturation des sociétés. 5. Validation juridique et marque. 6. Comptes multiples société, pagination (position en direct : faite, voir ci-dessous).

## Méthode par fonction
Plan court → tests d'abord (API) → code → relecture → contrôle sécurité si données personnelles ou authentification → tests + typecheck → envoi → **CI vérifiée** → compte rendu honnête (fait / vérifié / non vérifié).

## Hébergement
Hostinger : site clicab.fr (hébergement web, déploiement par archive zip via le connecteur) ; VPS KVM 2 (`76.13.255.155`, Ubuntu) pour l'API, le back-office et le suivi (sous-domaines `api`, `admin`, `suivi`). Pas de terminal sur le VPS : tout passe par le gestionnaire Docker de hPanel.
