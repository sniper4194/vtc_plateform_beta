# HopCab — système de design unifié

Ce document est la référence commune du site public, de l'application chauffeur et de la tour de contrôle.

## Principes

1. Une seule architecture visuelle.
2. Deux palettes au choix : Classique et Menthe.
3. Le thème ne change jamais la disposition ni le comportement.
4. Les informations opérationnelles passent avant les informations commerciales.
5. Les fonctions secondaires sont repliables, jamais supprimées.
6. La couleur rouge est réservée aux erreurs, urgences et éléments réellement bloquants.
7. Le jaune ou le menthe servent d'accent, pas de fond dominant.
8. Les pictogrammes décoratifs et les émojis ne constituent pas une navigation.

## Palettes

| Rôle | Classique | Menthe |
|---|---:|---:|
| Fond | `#F4F3EF` | `#F0FBF5` |
| Surface | `#FFFFFF` | `#FFFFFF` |
| Surface secondaire | `#E9EDF0` | `#E1F5EC` |
| Texte principal | `#13263B` | `#13244F` |
| Texte secondaire | `#536579` | `#4A5B78` |
| Marque / bleu nuit | `#0B2A4A` | `#13244F` |
| Interaction | `#1552A0` | `#1D6B4C` |
| Accent | `#F7B30A` | `#82E4B6` |
| Succès | `#197A53` | `#1D7A52` |
| Danger | `#B52833` | `#B52833` |
| Bordure | `#D6DDE3` | `#CBE6DA` |

## Typographie

Police principale : pile système.

```css
system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif
```

| Usage | Taille | Graisse |
|---|---:|---:|
| Titre de page mobile | 32 px | 700 |
| Titre de section | 20 px | 700 |
| Titre de carte | 17 px | 700 |
| Corps | 16 px | 400 |
| Libellé | 14 px | 600 |
| Légende | 13 px | 400 |

Les pancartes destinées à être lues à distance sont une exception fonctionnelle.

## Espacement et formes

- Pas de base : 4 px.
- Espacements usuels : 8, 12, 16, 20, 24 et 32 px.
- Boutons : rayon 14 px.
- Cartes : rayon 18 px.
- Panneaux : rayon 24 px.
- Pastilles : rayon maximal.
- Cible tactile minimale : 48 × 48 px.
- Navigation mobile : 68 à 72 px.

## Hiérarchie des écrans

### Application chauffeur

- Accueil : carte et disponibilité.
- Radar : courses disponibles.
- Agenda : missions attribuées.
- Revenus : net, ventilation et rendement.
- Compte : fonctions administratives regroupées.

### Tour de contrôle

Toujours visibles :

- courses ;
- carte ;
- alertes ;
- chauffeurs ;
- import ;
- performance ;
- alarme.

Sous « Plus » :

- objets oubliés ;
- recrutement ;
- points de rendez-vous ;
- sociétés ;
- partenaires ;
- comptabilité ;
- CRM ;
- SAV ;
- équipe.

## Règles des cartes de course

Informations visibles immédiatement :

- heure ;
- trajet ;
- prix chauffeur ;
- statut ;
- catégorie ;
- besoin spécial ;
- paiement à bord ;
- accusé de réception chauffeur.

Informations repliables :

- partenaire ;
- gamme ;
- prix client ;
- plafond ;
- marge ;
- détails commerciaux.

## Accessibilité

- Contraste AA minimum pour le texte normal.
- Libellé textuel pour chaque contrôle.
- État sélectionné communiqué aux technologies d'assistance.
- Navigation utilisable au clavier dans le dispatcher.
- Aucune information portée uniquement par la couleur.
- Animation réduite ou supprimée lorsque le système demande moins de mouvements.

## Gouvernance

Toute nouvelle interface doit :

1. utiliser les jetons de cette page ;
2. fonctionner avec les deux palettes sans changer de géométrie ;
3. conserver les règles métier existantes ;
4. être testée sur petit écran et ordinateur ;
5. passer compilation, typage et tests avant fusion.
