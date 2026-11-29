# CliCab — Politique de cybersécurité

Version 1.0 — Référentiel interne à valider — Priorité P0

## 1. Objectifs et périmètre

Appliquer Security by Design, Privacy by Design, Zero Trust et défense en profondeur. Protéger la confidentialité, l'intégrité et la disponibilité des applications client et chauffeur, portail hôtels/B2B, dispatch, back-office, API, PostgreSQL, Docker, Hostinger, GitHub, CI/CD, paiements, SMS, GPS et moteurs Loop, Intent, Predict, Shield et Connect. Aucun système n'est invulnérable.

## 2. Menaces prioritaires

Compromission des comptes administrateurs, fuite de secrets, accès inter-partenaire, fraude financière, ransomware, intrusion serveur, compromission CI/CD, usurpation chauffeur, GPS falsifié, fausses réservations, double attribution, abus SMS, DDoS et menace interne. Maintenir un modèle de menaces avec actifs, frontières de confiance, risques, responsables et preuves de mitigation.

## 3. Architecture Zero Trust

```mermaid
flowchart TD
 Internet --> WAF[WAF et protection DDoS]
 WAF --> Proxy[Reverse proxy TLS]
 Proxy --> API[API et contrôles d'accès]
 API --> Services[Services applicatifs]
 Services --> DB[PostgreSQL privé]
 Services --> Audit[Audit et surveillance]
 DB --> Backup[Sauvegardes chiffrées et isolées]
```

Refus par défaut, moindre privilège, authentification et autorisation côté serveur pour chaque opération. Aucun service interne directement exposé.

## 4. Identités et sessions

- MFA obligatoire pour administrateurs, finance et dispatch ; privilégier WebAuthn/passkeys pour les accès sensibles. Comptes individuels, aucun compte partagé ou par défaut.
- Bibliothèques reconnues ; OAuth 2.0/OIDC si adapté ; Argon2id pour les mots de passe locaux ; phrases de passe longues et contrôle des mots de passe compromis.
- Access tokens courts, rotation et révocation des refresh tokens, détection de réutilisation ; validation signature, algorithme, audience, émetteur et expiration JWT.
- Cookies Secure, HttpOnly, SameSite et protection CSRF selon architecture ; stockage mobile Keychain/Keystore. Aucun token sensible dans URL ou logs.
- OTP à usage unique, expiration, quotas par compte/IP/appareil/numéro, protection contre l'énumération et la fraude SMS. SMS seul interdit pour les administrateurs.
- Réauthentification pour changements sensibles ; révocation des sessions compromises ; procédure de récupération de compte sécurisée.

## 5. Autorisations et isolation B2B

| Rôle proposé | Périmètre |
|---|---|
| SUPER_ADMIN | Administration exceptionnelle |
| ADMIN | Administration fonctionnelle autorisée |
| DISPATCHER | Missions autorisées |
| FINANCE | Facturation et paiements |
| SUPPORT | Assistance limitée |
| PARTNER_ADMIN / HOTEL_AGENT | Organisation propre |
| DRIVER | Missions et données propres |
| CUSTOMER | Réservations propres |
| AUDITOR | Consultation contrôlée |

RBAC/ABAC, contrôle de propriété de chaque objet, vérification du tenant côté serveur, révocation immédiate des droits inutiles. Isoler réservations, passagers, factures, tarifs, rapports, clés, webhooks et documents. Tester systématiquement les accès croisés. Envisager PostgreSQL RLS en défense complémentaire, après validation.

## 6. API et webhooks

HTTPS, validation stricte des schémas, quotas, limites de taille et de durée, pagination, erreurs génériques, inventaire des endpoints, désactivation des routes obsolètes. Prévenir SQLi, XSS, CSRF, BOLA, BFLA, SSRF, mass assignment, traversée de chemins, injection de commandes et désérialisation dangereuse. Requêtes paramétrées, listes d'autorisation pour destinations sortantes et contrôles de fichiers téléversés (taille, type réel, stockage privé, analyse).

Clés partenaires distinctes par tenant et environnement, permissions limitées, rotation/révocation, quotas et audit ; jamais de clé privée dans le frontend. Webhooks signés, horodatés, protection anti-rejeu, identifiant unique et traitement idempotent.

## 7. Réservations et dispatch

Le serveur est l'unique source de vérité pour prix, commission, chauffeur, statut, paiement et annulation. Transactions atomiques, contraintes d'unicité, verrouillage adapté, idempotence et contrôle des transitions. Une mission ne peut avoir deux affectations actives.

Machine à états cible : CREATED → CONFIRMED → OFFERED → ACCEPTED → DRIVER_EN_ROUTE → ARRIVED → IN_PROGRESS → COMPLETED. Annulations, réattributions et corrections suivent des transitions autorisées et auditées. Tester les courses concurrentes, les pertes réseau et les notifications dupliquées.

## 8. Sécurité financière

- B2C : commission fixe de 20 % sur la base contractuellement définie. B2B : tarification contractuelle. Calcul exclusivement serveur, règles versionnées, horodatées et auditées ; conserver le tarif applicable à chaque mission.
- Prestataire de paiement reconnu ; ne jamais conserver PAN complet ou cryptogramme ; vérifier montants et signatures des webhooks ; réconciliation, idempotence, prévention des remboursements multiples.
- Modification IBAN : réauthentification, notification sur canal déjà vérifié, contrôle antifraude, validation supplémentaire selon risque, audit et délai de sécurité à arbitrer.
- Double validation des opérations sensibles au-delà de seuils à définir ; séparation des fonctions et contrôle des exports financiers.

## 9. Fraude, GPS et données

Vérifier identité et validité des documents professionnels, détecter incohérences GPS, courses fictives, abus promotionnels et faux partenaires. Les signaux ne constituent pas automatiquement des preuves : contrôle humain et recours.

Géolocalisation limitée aux périodes autorisées, collecte minimale, accès restreint, durée de conservation définie. Liens de suivi temporaires, imprévisibles et révocables, limités à une mission. Chiffrement en transit et protection au repos ; aucune surveillance permanente injustifiée.

## 10. Web et mobile

CSP, HSTS après validation HTTPS, protection clickjacking, nosniff, Referrer-Policy, Permissions-Policy, CORS restrictif, encodage des sorties, aucun débogage public. Applications mobiles signées, permissions minimales, cache protégé, effacement à la déconnexion, aucun secret embarqué. Les contrôles mobiles ne remplacent jamais les contrôles serveur.

## 11. Hostinger et réseau

OS maintenu, correctifs, pare-feu restrictif, SSH par clés, accès administratif privé/VPN si possible, désactivation des mots de passe SSH et du root direct après vérification d'un accès de secours. Surveillance des connexions, ressources et synchronisation horaire.

| Port | Politique cible |
|---|---|
| 80 | Redirection HTTPS si nécessaire |
| 443 | HTTPS public |
| 22 | Administration restreinte |
| 5432 / 6379 | Privés uniquement |
| 2375 | Non exposé |
| Autres | Fermés par défaut |

Vérifier aussi les règles Docker et IPv6 : un port publié peut contourner certaines règles de pare-feu. Ne jamais modifier SSH ou pare-feu sans accès de secours testé.

## 12. Docker et PostgreSQL

Conteneurs non-root lorsque compatible, pas de mode privilégié ni socket Docker monté, images minimales maintenues et épinglées par digest, scans, capacités minimales, no-new-privileges, lecture seule si compatible, quotas ressources, réseaux séparés, health checks et volumes protégés.

PostgreSQL privé, comptes distincts et non-superutilisateurs pour applications, privilèges minimaux, requêtes paramétrées, chiffrement adapté, sauvegardes chiffrées, audit des opérations critiques, migrations versionnées et restauration testée. Données fictives ou correctement anonymisées en test.

## 13. Secrets et GitHub

Aucun secret dans Git, frontend, images, logs, documentation ou prompts IA. Gestionnaire de secrets, séparation par environnement, rotation et révocation immédiate après exposition ; supprimer un commit ne suffit pas.

Dépôt privé, MFA, branches protégées, pull requests, contrôles CI obligatoires, CODEOWNERS, revue sensible, Dependabot, secret scanning et push protection si disponibles, permissions minimales et inventaire des intégrations. Ne jamais exposer les secrets de production à du code non approuvé.

## 14. CI/CD et environnements

DEV, TEST, STAGING et PROD séparés : bases, secrets, clés, comptes, permissions et configurations. Aucun SMS, paiement ou chauffeur réel en préproduction sans autorisation explicite et contrôles adaptés.

Pipeline : PR → tests → SAST → audit dépendances → détection secrets → scan images → préproduction → tests sécurité → validation humaine → production → surveillance. Actions tierces épinglées à des SHA immuables, permissions minimales, artefacts vérifiés, SBOM et signature lorsque possible.

Outils candidats : CodeQL, Semgrep, Gitleaks, Trivy, Dependabot, OWASP ZAP (tests autorisés), Syft, Cosign. Choix selon budget et compatibilité.

## 15. Moteurs CliCab

- Loop : intégrité des chaînes, disponibilité réelle, prévention des affectations incompatibles.
- Intent : minimisation des préférences, liberté d'accepter/refuser.
- Predict : qualité des données, prévention de leur empoisonnement, confidentialité commerciale.
- Shield : liens de secours protégés, événements authentifiés, prévention des doubles affectations, traçabilité.
- Connect : isolation des portefeuilles clients, contrôle des exports, prévention du détournement.
- IA : contenus externes non fiables, défense contre injections de prompts, permissions minimales, sorties validées, confirmation humaine pour actions critiques, aucun transfert injustifié de données personnelles.

## 16. Audit et détection

Journaliser connexions, permissions, tarifs, IBAN, paiements, remboursements, réattributions, exports, accès sensibles, clés, déploiements, configurations et échecs de sauvegarde. Identifiant, UTC, acteur, action, ressource, résultat, corrélation et criticité. Logs protégés contre altération et suppression, sans secrets ni données bancaires sensibles.

WAF/DDoS, surveillance des anomalies API, intégrité des fichiers, alertes centralisées, surveillance des conteneurs, dépenses SMS et exports. Outils candidats : Cloudflare, CrowdSec, Wazuh, Falco, Prometheus, Grafana, Loki, Sentry avec filtrage des données sensibles.

## 17. Sauvegardes et ransomware

Stratégie 3-2-1-1-0 : trois copies, deux supports, une hors site, une isolée/immuable, zéro erreur de restauration vérifiée. Identifiants distincts de production. Cibles à valider : RPO 15 min, RTO 2 h, sauvegarde quotidienne, archivage WAL continu, vérification quotidienne, restauration mensuelle, exercice trimestriel. Ne contractualiser qu'après preuve.

## 18. Réponse aux incidents

SEV-1 critique, SEV-2 grave, SEV-3 limité, SEV-4 anomalie. Détecter, qualifier, alerter, préserver les preuves, contenir, révoquer les accès compromis, identifier la cause, corriger, restaurer, vérifier, notifier si nécessaire, produire un rapport. Désigner un responsable et un canal confidentiel de signalement avant lancement.

RGPD : documenter les violations ; notifier la CNIL dans les 72 h suivant la prise de connaissance lorsque la violation présente un risque pour les personnes ; informer les personnes sans délai indu en cas de risque élevé, sous réserve des exceptions légales.

## 19. Conformité

Registre des traitements, conservation, droits RGPD, sous-traitants, transferts internationaux, analyse d'impact si requise, suppression/anonymisation. Référentiels : RGPD, CNIL, ANSSI, OWASP Top 10/API Top 10/ASVS/MASVS, CIS Benchmarks, NIST CSF 2.0/SSDF, ISO 27001/27002 et PCI DSS selon périmètre. Aucune certification revendiquée.

## 20. Tests obligatoires

| ID | Contrôle | Priorité |
|---|---|---|
| SEC-T001 | Accès sans authentification | P0 |
| SEC-T002 | Token expiré | P0 |
| SEC-T003 | Accès mission autre chauffeur | P0 |
| SEC-T004 | Accès autre hôtel | P0 |
| SEC-T005 | Élévation de privilèges | P0 |
| SEC-T006 | Injection SQL | P0 |
| SEC-T007 | XSS | P0 |
| SEC-T008 | CSRF | P0 |
| SEC-T009 | Abus OTP | P0 |
| SEC-T010 | Manipulation prix | P0 |
| SEC-T011 | Manipulation commission | P0 |
| SEC-T012 | Rejeu webhook | P0 |
| SEC-T013 | Double paiement | P0 |
| SEC-T014 | Double attribution | P0 |
| SEC-T015 | Exposition PostgreSQL | P0 |
| SEC-T016 | Secrets Git | P0 |
| SEC-T017 | Secrets logs | P0 |
| SEC-T018 | Isolation environnements | P0 |
| SEC-T019 | Révocation session | P0 |
| SEC-T020 | Restauration sauvegardes | P0 |
| SEC-T021 | Falsification GPS | P1 |
| SEC-T022 | Abus liens suivi | P0 |
| SEC-T023 | Upload dangereux | P0 |
| SEC-T024 | Abus clés partenaires | P0 |
| SEC-T025 | Modification IBAN frauduleuse | P0 |
| SEC-T026 | Compromission simulée compte | P0 |
| SEC-T027 | Surcharge API | P1 |
| SEC-T028 | Continuité dispatch | P0 |
| SEC-T029 | Isolation Connect | P0 |
| SEC-T030 | Intégrité artefacts | P0 |

Tests uniquement sur systèmes autorisés et maîtrisés. Conserver preuves, résultats, versions et dates. Un test non exécuté n'est jamais réussi.

## 21. Correction des vulnérabilités

Critique : confinement immédiat, correction cible 24 h ; élevée : 72 h ; moyenne : 30 jours ; faible : 90 jours. Ajuster selon exploitation active, exposition, données et protections compensatoires. Dérogations documentées, approuvées, temporaires.

## 22. Instructions Codex

Lire SECURITY.md avant toute tâche ; identifier risques, permissions, données, isolation et impacts métier ; ajouter et exécuter les tests ; documenter les résultats. Ne jamais contourner authentification, autorisation, TLS ou tests, coder des secrets en dur, exposer les services internes, créer une porte dérobée, utiliser des données personnelles réelles en test, supprimer les preuves ou modifier la production sans autorisation. Voir AGENTS.md.

## 23. Security Release Gate

Bloquer la production si vulnérabilité critique exploitable, secret exposé, échec des tests critiques d'autorisation/isolation/finance/dispatch, sauvegarde non vérifiée, migration sensible sans reprise, service interne exposé, artefact non vérifié ou surveillance minimale absente. Un contrôle critique non testé est bloquant. Validation humaine obligatoire pour les mises en production sensibles.

## 24. Feuille de route

1. Audit initial : inventaire, flux, accès, GitHub, Docker, Hostinger, PostgreSQL, authentification, secrets et menaces.
2. Protection P0 : MFA, autorisations, isolation B2B, SSH, pare-feu, secrets, paiements, API et sauvegardes.
3. Industrialisation : CI/CD, scans, audit, tests, conteneurs, procédures.
4. Surveillance : détection intrusions, alertes, fraude et anomalies.
5. Validation indépendante : audit externe, pentest autorisé, corrections, contre-audit et exercice de reprise.

## 25. Indicateurs et preuves

Cibles : zéro vulnérabilité critique exploitable ouverte, zéro secret exposé, zéro service interne public, 100 % MFA administrateurs, 100 % contrôles CI et tests critiques réussis, 100 % opérations financières sensibles auditées, 100 % tests d'isolation réussis et restaurations planifiées vérifiées. Tenir un registre des contrôles PASS/FAIL/NOT TESTED avec responsable et preuve.

## 26. Références officielles

- https://owasp.org/www-project-top-ten/
- https://owasp.org/www-project-api-security/
- https://owasp.org/www-project-application-security-verification-standard/
- https://mas.owasp.org/
- https://cyber.gouv.fr/
- https://www.cnil.fr/
- https://www.nist.gov/cyberframework
- https://www.cisecurity.org/cis-benchmarks

## 27. Limites et décisions ouvertes

Politique cible, pas audit de l'existant. Architecture, rôles, outils, seuils financiers, délais de correction, RPO/RTO et budget à confirmer. Les références n'ont pas été revérifiées en ligne pour cette version. Aucune protection n'est réputée déployée sans preuve.

**SECURITY FIRST — NO SECURITY BYPASS — NO UNVERIFIED PRODUCTION RELEASE**
