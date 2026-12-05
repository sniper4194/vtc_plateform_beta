# Chantier HopCab — consolidation et modernisation

## Statut

- Branche de travail : `codex/hopcab-modernisation`
- Branche source préservée : `claude/optimistic-maxwell-sagq8e`
- Production et branche `main` : inchangées
- Principe : amélioration progressive, aucune suppression fonctionnelle non validée

## Vision

HopCab doit proposer une expérience moderne, calme et immédiatement compréhensible pour le chauffeur, le dispatcher, le partenaire et le voyageur.

> Montrer la bonne information au bon moment, avec une action principale évidente.

Le site, l'application chauffeur, le back-office et le suivi voyageur doivent appartenir au même système de marque.

## Ce qui est conservé

Le travail existant reste la base fonctionnelle, notamment :

- API et modèle de données ;
- tarification B2B/B2C et règles de rémunération ;
- dispatch, attribution et réattribution ;
- application chauffeur et production APK ;
- suivi de vol ;
- agenda, revenus, documents, échéances et préférences ;
- sauveteurs, incidents, objets oubliés et preuves de mission ;
- CRM, partenaires, sociétés et recrutement ;
- back-office, rôles et audit ;
- site HopCab et suivi voyageur ;
- Docker, staging, sauvegardes et procédures ;
- tests et documentation métier existants.

Une fonction peut être déplacée, regroupée ou présentée progressivement pour simplifier l'interface, mais elle n'est pas retirée sans décision explicite.

## Principes UX obligatoires

1. Une action principale maximum par écran.
2. Compréhension de la fonction de l'écran en moins de trois secondes.
3. Informations organisées par priorité métier.
4. Texte court ; explications détaillées accessibles à la demande.
5. Pas d'emoji comme icône d'interface.
6. Une seule bibliothèque d'icônes.
7. Zones tactiles d'au moins 48 × 48 px.
8. Contraste WCAG AA minimum.
9. Aucun contenu sous les barres système Android.
10. Animations courtes, utiles et désactivables.
11. Les états vide, chargement, erreur, hors ligne et réseau lent sont conçus.
12. Les fonctions critiques restent contrôlées côté serveur.

## Design system HopCab

### Thème Classique — thème par défaut

- fond : `#F4F3EF`
- cartes : `#FFFFFF`
- texte : `#13263B`
- bleu marine : `#0B2A4A`
- bleu interactif : `#1552A0`
- accent jaune : `#F7B30A`
- texte secondaire : `#536579`
- succès / en ligne : `#197A53`

Le jaune est réservé aux actions prioritaires, à l'onglet actif et à quelques informations financières.

### Thème Menthe — thème alternatif

- fond : `#F0FBF5`
- cartes : `#FFFFFF`
- texte / marine : `#13244F`
- vert interactif : `#1D6B4C`
- accent menthe : `#82E4B6`
- surface secondaire : `#E1F5EC`
- succès / en ligne : `#1D7A52`

Les deux thèmes utilisent exactement les mêmes composants, dimensions, contenus et comportements.

## Parcours prioritaires

### Chauffeur

1. Connexion
2. Accueil et état En ligne / Hors ligne
3. Radar des missions
4. Consultation et acceptation / proposition
5. Agenda
6. Mise en route
7. Arrivée et attente
8. Voyageur à bord
9. Fin de mission
10. Revenus et versements
11. Assistance, incident et sauveteur
12. Profil, documents et échéances

### Dispatcher

1. Vue opérationnelle des missions
2. Courses sans chauffeur
3. Chauffeurs disponibles
4. Retards et suivi de vol
5. Incidents et urgences
6. Attribution / réattribution
7. Suivi de mission
8. Partenaires et sociétés
9. Contrôle financier selon rôle
10. Journal d'audit

## Phases de réalisation

### Phase 0 — inventaire et sécurisation

- cartographier applications, packages, routes, données et rôles ;
- identifier les doublons CliCab/HopCab ;
- vérifier secrets, environnements, workflows et dépendances ;
- établir les tests existants et manquants ;
- ne rien déployer.

### Phase 1 — fondations UI

- créer les design tokens Classique et Menthe ;
- supprimer les dépendances typographiques inutiles ;
- définir typographie, espacements, cartes, boutons, champs, badges et navigation ;
- créer les composants partagés ;
- ajouter les tests des thèmes et de l'accessibilité de base.

### Phase 2 — parcours chauffeur principal

- Accueil ;
- Radar ;
- détail de course ;
- Agenda ;
- mission en cours ;
- navigation inférieure.

### Phase 3 — compte et fonctions secondaires

- Revenus ;
- profil et documents ;
- préférences ;
- échéances ;
- incidents ;
- sauveteurs ;
- objets oubliés ;
- parrainage.

### Phase 4 — dispatcher et back-office

- nouvelle hiérarchie opérationnelle ;
- tableau des alertes ;
- missions et chauffeurs ;
- carte ;
- filtres ;
- vues CRM, partenaires et sociétés ;
- responsive ordinateur et tablette.

### Phase 5 — cohérence globale

- site public ;
- suivi voyageur ;
- portail partenaire ;
- documents et e-mails transactionnels ;
- suppression contrôlée des anciens noms et styles.

### Phase 6 — validation

- tests automatisés ;
- tests Android sur téléphone réel ;
- vérification des parcours dispatcher ;
- tests de contraste et tailles tactiles ;
- revue sécurité ;
- APK de préproduction ;
- validation humaine avant toute fusion ou mise en production.

## Règles Git

- aucune modification directe de `main` ;
- commits courts et explicites ;
- une modification fonctionnelle par lot ;
- tests et rapport de sécurité dans chaque Pull Request ;
- aucune suppression de branche avant validation ;
- aucune mise en production automatique depuis la branche de chantier.

## Critères de réussite

- marque HopCab cohérente sur tous les produits ;
- interface comprise sans formation ;
- réduction nette de la densité visuelle ;
- fonctions existantes préservées ;
- thèmes Classique et Menthe cohérents ;
- application utilisable d'une main ;
- dispatcher capable d'identifier une urgence immédiatement ;
- aucune régression d'autorisation, de tarification ou d'attribution ;
- tests critiques PASS avant production.

## Sécurité

Cette modernisation ne doit jamais affaiblir l'authentification, les autorisations, l'isolation B2B, l'intégrité des prix, l'attribution exclusive, la protection des documents ou l'audit.

Le Security Release Gate de `SECURITY.md` reste obligatoire.

## Première livraison attendue

Un lot démontrable comprenant :

- design tokens Classique et Menthe ;
- composants fondamentaux ;
- navigation inférieure modernisée ;
- écrans Accueil et Radar modernisés ;
- comparaison avant / après ;
- tests et instructions de rollback.

## SECURITY REVIEW

Modification : création du cadre de consolidation et de modernisation.

Fichiers concernés : `docs/HOPCAB_MODERNISATION.md`.

Risques identifiés : aucun changement d'exécution ; risque documentaire limité à une mauvaise interprétation du périmètre.

Contrôles appliqués : préservation explicite des fonctions et branches ; aucune donnée personnelle ; aucun secret ; aucun déploiement.

Tests exécutés : non applicables à ce document.

Résultats et preuves : branche isolée créée depuis la branche Claude la plus complète.

Vulnérabilités restantes : audit technique à effectuer pendant la phase 0.

Impact RGPD : aucun.

Impact financier : aucun.

Impact multi-tenant : aucun.

Procédure de rollback : supprimer uniquement ce commit de la branche de chantier ; aucune autre branche n'est affectée.

Décisions nécessitant validation : aucune pour le démarrage du chantier.

Statut : PASS
