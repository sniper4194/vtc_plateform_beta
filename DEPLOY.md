# Mise en ligne sur Hostinger

Ce guide prépare la mise en ligne. Rien n'est déployé tant que les étapes ci-dessous ne sont pas faites.

## Avant de commencer : trois décisions

1. **Le nom de domaine.** Vérification faite chez Hostinger le 4 décembre 2026 :
   `hopcab.fr` et `hopcab.com` ne sont **pas disponibles** ; `hopcab.eu`, `hopcab.net`, `hopcab.io`,
   `hopcab.app` et `hopcab.taxi` le sont. Tant que le domaine n'est pas choisi, on peut tester sur
   l'adresse gratuite fournie par Hostinger (`*.hostingersite.com`).
2. **Le plan d'hébergement.** Les applications Node.js sont proposées sur les plans **Business** et **Cloud**.
   Le compte utilise le plan `hostinger_unlimited_v6` : il faut vérifier dans hPanel (Sites web → Ajouter un site →
   Application Node.js) que l'option est disponible. Sinon, il faut passer au plan Business ou Cloud.
3. **Le site sur lequel déployer.** Un déploiement **remplace tout le contenu du site cible**. Le site `clicab.fr`
   existe déjà sur le compte : ne pas déployer dessus. Créer un nouveau site pour le nouveau domaine.

## 1. Préparer le dépôt GitHub

L'application se déploie depuis GitHub (déjà connecté à Hostinger). Déployer la branche `main` une fois le code
validé et fusionné, ou une branche de test pour un premier essai.

## 2. Créer le site Node.js sur Hostinger

- Créer un site pour le domaine choisi (ou l'adresse gratuite).
- Réglages de construction :

| Réglage | Valeur |
|---|---|
| Version de Node.js | **22** (22.13 ou plus : base SQLite intégrée) |
| Type d'application | `express` ou `other` |
| Fichier d'entrée | `src/server.js` |
| Dossier racine | `.` |
| Commande de build | `build` (ne fait rien, l'application n'a pas de compilation) |
| Gestionnaire de paquets | `npm` |

## 3. Variables d'environnement

À saisir dans hPanel (jamais dans le dépôt). Les valeurs entre chevrons sont à remplacer.

| Variable | Valeur | Pourquoi |
|---|---|---|
| `DB_PATH` | `/home/<utilisateur>/hopcab-data/hopcab.db` | **Important** : en dehors du dossier du site, sinon chaque déploiement efface la base |
| `BACKUP_DIR` | `/home/<utilisateur>/hopcab-data/sauvegardes` | sauvegarde quotidienne automatique (7 conservées) |
| `ADMIN_TOKEN` | un code aléatoire de 32 caractères ou plus | accès au back-office `/gestion` |
| `COOKIE_SECURE` | `1` | cookies réservés à HTTPS, en-tête HSTS |
| `TRUST_PROXY` | `1` | lit l'adresse du visiteur derrière le proxy de Hostinger (limite de connexion par visiteur) |
| `AUTO_APPROVE` | *(ne pas définir)* | les chauffeurs doivent être validés à la main |
| `DEMO` | *(ne pas définir)* | jamais en production |

`<utilisateur>` est l'identifiant de l'hébergement (visible dans hPanel). Pour générer `ADMIN_TOKEN` sous PowerShell :

```bash
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
```

## 4. Déployer

Lancer le premier build depuis la branche choisie, puis activer le déploiement automatique à chaque `push`.
Attendre la fin du build (quelques minutes) et lire les journaux en cas d'échec.

## 5. Vérifier

- `https://<domaine>/healthz` répond `{"ok":true}`.
- `https://<domaine>/` affiche la page de connexion chauffeur.
- `https://<domaine>/gestion` demande le code `ADMIN_TOKEN`.
- Après un redéploiement, les comptes et les courses sont toujours là (preuve que `DB_PATH` est bien hors du site).
- Si `/healthz` répond 503 ou que le journal parle de `node:sqlite`, la version de Node.js est trop ancienne.

## 6. Premiers pas en production

1. Ouvrir `/gestion`, créer un donneur d'ordre : la clé d'API s'affiche **une seule fois**, la transmettre en privé.
2. Le donneur d'ordre envoie ses courses sur `POST https://<domaine>/api/partner/rides` (voir le README) ;
   ou importer un fichier CSV depuis `/gestion`.
3. Les chauffeurs s'inscrivent ; valider chaque compte dans `/gestion` après vérification de la carte VTC.

## 7. Sauvegardes et reprise

- Une sauvegarde est créée au démarrage (si la dernière a plus de 20 h) puis toutes les 24 h, dans `BACKUP_DIR`.
- **Téléchargez régulièrement le dossier des sauvegardes** (gestionnaire de fichiers de hPanel) : une sauvegarde
  stockée sur le même serveur ne protège pas d'une perte du serveur.
- Restauration : arrêter l'application, remplacer le fichier `DB_PATH` par une sauvegarde, redémarrer.

## 8. Ce que cette mise en ligne ne couvre pas encore

- paiement et facturation des chauffeurs ;
- e-mails (pas de réinitialisation de mot de passe) ;
- notifications aux chauffeurs ;
- base MySQL : si l'hébergement n'autorise pas l'écriture du fichier SQLite hors du site, il faudra adapter
  `src/db.js` et `src/repo.js` (schéma en SQL standard).
