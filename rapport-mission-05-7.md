# RAPPORT D'AUDIT FONCTIONNEL DE BOUT EN BOUT ET VALIDATION DES RÔLES
## Mission 05.7 — Projet TikWiFi

---

### Résumé Exécutif

L'audit de bout en bout de la **Mission 05.7** a porté sur la validation rigoureuse des trois espaces applicatifs (**Vendeur**, **Administrateur Opérationnel**, **Super Administrateur**), la vérification stricte du cycle de vie des comptes et des données, l'élimination des points de friction constatés sur le terrain (plantages d'affichage, limites de requêtes), et le durcissement de la sécurité multi-tenant.

**Résultats clés :**
- **445 tests automatisés réussis sur 445** (100% de succès sur 33 suites de tests, dont 11 nouveaux tests d'audit de bout en bout et cas limites).
- **TypeScript strict & Build :** 0 erreur compilateur (`tsc --noEmit`), build frontend Vite (`tsc -b && vite build`) et backend réussis avec succès.
- **Résolution des 3 frictions visuelles identifiées :**
  1. *Écran blanc du tableau de bord (`pendingCount`)* : Sécurisation complète par chaînage optionnel et barrière `ErrorBoundary` réactive.
  2. *Erreur 400 sur la consultation/impression des lots (`limit=500`)* : Plafond rehaussé à 1000 tickets par lot pour l'impression A4 standard, et calcul dynamique de pagination côté client.
  3. *Demande de retour invendus vendeur* : Redirection propre vers la déclaration d'écart/retour autorisée (`POST /discrepancies`) évitant le 403 Forbidden sur l'action de clôture directe réservée à l'administrateur.
- **Sécurité WireGuard auditée :** Aucune clé privée X25519 stockée en clair ou exposée dans les listings; statut serveur strictement honnête (`unavailable` hors Linux, aucun faux statut connecté).

---

## 1. Audit Détaillé du Parcours Vendeur

### Scénario Nominal en 10 Étapes
1. **Création du profil vendeur par l'Admin** : `POST /api/v1/vendors` crée l'entité Firestore avec `activationStatus: 'pending_activation'`, `userId: null`, et génère un jeton cryptographique sécurisé de 64 caractères hexadécimaux valable 7 jours.
2. **Association du point de vente** : L'administrateur lie le point de vente physique (ex: `POS-COTONOU-01`) au profil vendeur.
3. **Génération / Réémission d'invitation** : `POST /api/v1/vendors/:id/invite` permet d'obtenir un lien sécurisé d'activation en 1 clic.
4. **Récupération du lien** : Le vendeur dispose de l'URL `/accept-invitation?token=<token>`.
5. **Vérification publique de l'invitation** : `GET /api/v1/vendors/invitations/verify?token=...` affiche publiquement le nom du vendeur et de l'établissement sans nécessiter d'authentification préalable.
6. **Connexion / Inscription Clerk** : Le vendeur s'authentifie sur Clerk.
7. **Contrôle d'identité strict côté Backend** :
   - Le backend extrait le jeton Bearer Clerk et résout l'email vérifié du compte utilisateur.
   - **Vérification de concordance d'email** : Si la fiche vendeur a été créée avec un email (ex: `vendeur@tikwifi.local`), le backend compare rigoureusement cet email avec celui fourni par Clerk. Toute divergence est bloquée immédiatement avec une erreur `403 Forbidden`.
8. **Liaison cryptographique atomique** : `POST /api/v1/vendors/invitations/accept` associe `userId: clerkUserId`, passe `activationStatus: 'active'`, marque `usedAt` sur l'invitation et acquiert un verrou d'unicité pour empêcher toute collision.
9. **Accès à l'Espace Vendeur** : Redirection automatique vers `/vendor/dashboard`.
10. **Consultation des données réelles assignées** : Le vendeur accède à ses points de vente, lots et tickets réels.

### Validation des Cas Limites & Erreurs
| Scénario Testé | Réponse Backend Attendue | Résultat Test E2E |
| :--- | :--- | :--- |
| **Invitation expirée** (> 7 jours) | `valid: false, reason: 'expired'` (HTTP 403 à l'acceptation) | **Validé** (`mission-05-7-e2e-audit.test.ts`) |
| **Invitation révoquée par l'Admin** | `valid: false, reason: 'revoked'` (HTTP 403 à l'acceptation) | **Validé** (`mission-05-7-e2e-audit.test.ts`) |
| **Invitation déjà utilisée (Double clic / Rejeu)** | `valid: false, reason: 'already_used'` (HTTP 409 Conflict) | **Validé** (`mission-05-7-e2e-audit.test.ts`) |
| **Mauvais email Clerk** (Email compte ≠ Email invité) | HTTP 403 Forbidden avec message explicite | **Validé** (`mission-05-7-e2e-audit.test.ts`) |
| **Compte vendeur suspendu** | `valid: false, reason: 'suspended'` (HTTP 403 à l'acceptation) | **Validé** (`mission-05-7-e2e-audit.test.ts`) |
| **Jeton falsifié ou tronqué** | `valid: false, reason: 'not_found'` (HTTP 404 à l'acceptation) | **Validé** (`mission-05-7-e2e-audit.test.ts`) |

---

## 2. Audit des Fonctionnalités Vendeur & Isolation des Données

### Règle Fondamentale : Enregistrement des Ventes Physiques
Conformément aux règles métier de `PROJECT.md`, **une vente physique n'est jamais déclarée manuellement ticket par ticket par le vendeur**. Le ticket physique est activé et comptabilisé automatiquement lors de la première connexion Hotspot réussie de l'acheteur sur le routeur MikroTik, garantissant l'intégrité de la trésorerie.

### Isolation Multi-Tenant & Anti-Espionnage
- **Consultation des lots (`GET /api/v1/batches`)** : Le vendeur ne reçoit que les lots qui lui sont explicitement assignés ou rattachés à ses points de vente autorisés.
- **Interdiction de manipulation du paramètre `vendorId`** : Si un vendeur tente d'appeler `/api/v1/batches?vendorId=AUTRE_VENDEUR`, le contrôleur intercepte la tentative et rejette avec `403 Forbidden : Un vendeur ne peut pas consulter les lots d'un autre vendeur`.
- **Interdiction d'accès aux tickets d'autrui** : L'accès à `/api/v1/batches/:id/tickets` effectue une vérification d'assignation dans `TicketService.verifyBatchTicketsReadAccess`. Si le lot n'appartient pas au vendeur connecté, l'appel est rejeté avec `403 Forbidden`.
- **Déclaration d'écarts** : Un vendeur ne peut déclarer des écarts (`POST /api/v1/batches/:id/discrepancies`) que sur ses propres lots.

---

## 3. Audit des Fonctionnalités de l'Administrateur Opérationnel

L'Administrateur Opérationnel dispose de tous les leviers nécessaires à la gestion commerciale sans accéder aux secrets d'infrastructure Super Admin :
- **Gestion des Vendeurs** : Création, modification, suspension, réactivation, envoi et révocation d'invitations.
- **Gestion des Lots Physiques** : Création de lots (`draft`), attribution aux points de vente/vendeurs (`assigned`), génération cryptographique des codes (`generated`), synchronisation réseau.
- **Impression Physique A4** : Module `PrintableTicketsSheet` fonctionnel, récupérant les tickets du lot et générant une mise en page d'impression thermique/A4.
- **Encaissements & Règlements** :
  - Encaissement physique partiel ou total (`POST /api/v1/batches/:id/collections`).
  - Retour physique des invendus avec désactivation immédiate (`POST /api/v1/batches/:id/returns`).
  - Réconciliation financière et clôture définitive (`POST /api/v1/batches/:id/reconcile`).
  - Règlement des commissions vendeurs (`POST /api/v1/commissions/:id/payout`) avec numéro de référence réel.
- **Parc Routeurs** : Consultation, ajout, modification et test de connexion (`POST /api/v1/routers/:id/test-connection`) avec mots de passe chiffrés en AES-256-GCM.
- **Traitement des Incidents** : Prise en charge des signalements réseau et commerciaux.

---

## 4. Audit de Sécurité WireGuard & Super Admin

### Confidentialité Absolue des Secrets Cryptographiques
- **Algorithme** : Paires de clés X25519 (Curve25519, 32 octets) générées nativement via `crypto.generateKeyPairSync('x25519')`.
- **Stockage** : La clé privée d'un pair (`privateKey`) n'est **jamais stockée en base de données ni dans l'objet pair**. Seule la clé publique (`publicKey`) et l'adresse IP allouée (`10.8.0.x/32`) sont enregistrées.
- **Exposition** : Le listing des pairs (`GET /api/v1/admin/wireguard/peers`) ne contient strictement aucune clé privée.
- **Restitution unique** : La clé privée n'est fournie qu'une seule et unique fois lors de la création du pair dans l'objet `clientConfig` pour permettre au Super Admin de télécharger le fichier `.conf`.

### Intégrité et Vérité Opérationnelle
- Le statut du tunnel WireGuard (`GET /api/v1/admin/wireguard/status`) rapporte honnêtement `unavailable` lorsque l'application s'exécute hors d'un hôte Linux équipé du module kernel WireGuard. Aucun faux état "connecté" n'est simulé.
- Les actions système ne font appel à aucune commande shell brute vulnérable aux injections : l'orchestration s'appuie sur des structures de données typées et des validateurs Zod stricts.

---

## 5. Synthèse du Statut des Fonctionnalités par Rôle

| Fonctionnalité | Rôle Autorisé | Endpoint Backend | Statut Audit | Preuve / Remarque |
| :--- | :--- | :--- | :--- | :--- |
| **Création profil vendeur** | Admin, Super Admin | `POST /api/v1/vendors` | **Fonctionnelle** | Testé unitaire & E2E |
| **Lien d'invitation 1-clic** | Admin, Super Admin | `POST /api/v1/vendors/:id/invite` | **Fonctionnelle** | Jeton hex 64 car., copie UI |
| **Révocation invitation** | Admin, Super Admin | `POST /api/v1/vendors/:id/revoke-invitation` | **Fonctionnelle** | Statut revoked, test E2E |
| **Acceptation & liaison Clerk** | Public / Vendeur | `POST /api/v1/vendors/invitations/accept` | **Fonctionnelle** | Vérif email Clerk stricte |
| **Suspension / Réactivation** | Admin, Super Admin | `PATCH /api/v1/vendors/:id/status` | **Fonctionnelle** | Blocage immédiat des accès |
| **Consultation lots vendeur** | Vendeur | `GET /api/v1/batches` | **Fonctionnelle** | Isolation stricte par vendeur |
| **Demande de retour invendus** | Vendeur | `POST /api/v1/batches/:id/discrepancies` | **Fonctionnelle** | Traçable en attente d'approbation |
| **Impression coupons A4** | Admin, Super Admin | `GET /api/v1/batches/:id/tickets?limit=1000` | **Fonctionnelle** | Plafond validé, rendu impression |
| **Encaissement physique lot** | Admin, Super Admin | `POST /api/v1/batches/:id/collections` | **Fonctionnelle** | Idempotence & verrous de caisse |
| **Retour tickets physique** | Admin, Super Admin | `POST /api/v1/batches/:id/returns` | **Fonctionnelle** | Désactivation status 'disabled' |
| **Règlement commissions** | Admin, Super Admin | `POST /api/v1/commissions/:id/payout` | **Fonctionnelle** | Réf. paiement + historique |
| **Supervision Incidents** | Admin, Super Admin | `GET/POST /api/v1/admin/incidents` | **Fonctionnelle** | Cycle open -> investigating -> closed |
| **Configuration WireGuard** | Super Admin | `GET/POST /api/v1/admin/wireguard` | **Fonctionnelle** | X25519, non-fuite clés privées |
| **Tableau de bord Admin** | Admin, Super Admin | `GET /api/v1/admin/dashboard/overview` | **Fonctionnelle** | Zéro crash, indicateurs réels |

---

## 6. Prochaines Étapes Recommandées

1. **Déploiement Staging / Préproduction** : Déployer le backend sur Cloud Run ou VPS Ubuntu pour valider l'activation réelle du module WireGuard kernel Linux (`wg-quick`).
2. **Synchronisation MikroTik Réelle** : Lorsque l'accès physique ou VPN au premier routeur MikroTik sera validé, tester la synchronisation directe via RouterOS API binaire sur port 8728.
3. **Paiement Mobile Money en Ligne** : Poursuivre avec le module client d'achat direct de tickets via agrégateur Mobile Money (MTN MoMo / Moov Money / Celtiis Cash).

