# HopCab — suivi du chantier de modernisation

Mise à jour : 6 décembre 2026  
Branche : `codex/hopcab-modernisation`

## Règle de travail

- La branche issue du travail existant de Claude est conservée comme référence.
- Les changements sont isolés et réversibles.
- Aucun déploiement en production n'est effectué sans validation explicite.
- Les fonctions métier, contrôles d'accès et règles de sécurité ne sont pas simplifiés avec l'interface.

## Application chauffeur — réalisé

- Système de design sémantique partagé.
- Deux apparences publiques : Classique et Menthe.
- Migration des anciennes préférences vers Classique.
- Sélecteur de thème ramené à deux choix.
- Navigation inférieure simplifiée.
- Accueil carte allégé et statut En ligne/Hors ligne compact.
- Titres, filtres et listes harmonisés.
- Radar recentré sur les courses ; outils secondaires repliables.
- Agenda modernisé sans changement de parcours.
- Revenus hiérarchisés ; graphiques, historique et export repliables.
- Compte transformé d'une grille de pictogrammes en menus groupés.
- Messages et états vides simplifiés.
- Mode Mission allégé en conservant les confirmations de sécurité.
- Cibles tactiles principales de 48 px minimum.
- Tests de palette et de contraste ajoutés.

## Dispatcher — réalisé

- Deux apparences publiques : Classique et Menthe.
- Ancien thème Original migré vers Classique.
- Navigation principale ramenée aux espaces opérationnels quotidiens.
- Fonctions administratives regroupées sous « Plus ».
- Thème, compte et déconnexion regroupés dans le menu utilisateur.
- Alarme maintenue visible.
- Outils de simulation et files repliables.
- Filtre de gamme consolidé.
- Cartes de course séparées entre informations opérationnelles et détails commerciaux.
- Polices décoratives retirées du chargement.

## Site public — vérifié

- Palette Classique identique à l'application et au dispatcher.
- Palette Menthe identique à l'application et au dispatcher.
- Typographie système déjà active.
- Composants principaux déjà fondés sur les mêmes surfaces, bordures et rayons.
- Aucun changement visuel inutile appliqué pendant cette passe.
- Référence commune créée dans `docs/HOPCAB_DESIGN_SYSTEM.md`.

## Validation automatique

À chaque lot :

1. installation verrouillée des dépendances ;
2. migrations Prisma de test ;
3. génération Prisma ;
4. compilation de tous les projets ;
5. contrôle TypeScript ;
6. tests automatisés.

Les derniers lots terminés avant la présente mise à jour sont validés par la CI GitHub. Le lot courant doit rester vert avant ouverture d'une demande de fusion.

## Sécurité

- Aucun secret ajouté.
- Aucun contournement d'authentification.
- Aucun changement de rôle ou de permission.
- Aucune donnée réelle ajoutée aux tests.
- Aucune publication en production.
- Retour arrière possible commit par commit.

## Prochaines étapes

1. Vérification visuelle sur plusieurs largeurs Android.
2. Vérification tactile en situation chauffeur.
3. Vérification responsive du dispatcher sur ordinateur et tablette.
4. Revue des contrastes sur les deux thèmes.
5. Construction d'un APK de préproduction.
6. Recette fonctionnelle : disponibilité, offres, attribution, mission, paiement et notifications.
7. Comparaison finale avec le site HopCab.
8. Validation utilisateur avant demande de fusion et déploiement.
