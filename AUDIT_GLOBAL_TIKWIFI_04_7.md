# TIKWIFI — MISSION 04.7
# AUDIT GLOBAL DE CLÔTURE ET D'INVENTAIRE FONCTIONNEL DU BACKEND

**Projet :** TikWiFi Backend  
**Date de l'audit :** 31 Octobre 2026  
**Auditeur :** Antigravity (Google DeepMind)  
**Type d'intervention :** Audit technique et fonctionnel en lecture seule (Zéro modification de code, zéro écriture Firestore distante)  
**Référence documentaire :** PROJECT.md v2.15  
**Dernier commit Git audité :** `f4f29aa` (*feat(mikrotik): mission 04.6-f2 fiabilisation routeros, revocation et gestion erreurs*)  
**Statut global :** **FEU VERT POUR LE DÉMARRAGE DU FRONTEND (Périmètre Commercial & Supervision Opérationnelle)**

---

## 1. Contexte & Méthodologie d'Audit

Le projet TikWiFi a franchi les étapes majeures de construction de son socle métier et de résilience réseau (Missions 04.1 à 04.6-F2).  
Avant d'engager les développements de l'interface utilisateur (Frontend), le présent audit a été réalisé selon les principes stricts suivants :
1. **Vérité du code source :** Aucune fonctionnalité n'est réputée existante sur la seule foi de sa présence dans `PROJECT.md` ou d'anciens rapports ; chaque brique a été vérifiée dans le code source TypeScript (`backend/src`), les routes Express, les middlewares, les schémas Zod et les 28 suites de tests automatisés.
2. **Absence d'effets de bord :** Aucune écriture n'a été réalisée sur la base Firestore distante de production (`tikwifi-8c838`), aucune connexion vers un équipement MikroTik physique n'a été tentée, et aucun fichier de code n'a été modifié.
3. **Typologie stricte d'évaluation :**
   - `IMPLEMENTED` : Implémentée dans le code, fonctionnelle et couverte par des tests.
   - `PARTIAL` : Implémentée au niveau service/domaine mais non exposée via l'API REST ou incomplète.
   - `DOCUMENTED_ONLY` : Documentée ou mentionnée dans les spécifications/types mais sans logique métier.
   - `NOT_IMPLEMENTED` : Complètement absente du projet.
   - `BLOCKED` : Présente mais inutilisable en raison d'une dépendance externe non configurée.
   - `UNVERIFIED` : Impossible à confirmer avec les éléments disponibles.

---

## 2. État du Répertoire Git

- **Branche active :** `master`
- **Dernier commit :** `f4f29aa` (*feat(mikrotik): mission 04.6-f2 fiabilisation routeros, revocation et gestion erreurs*)
- **Historique récent des 5 derniers commits :**
  1. `f4f29aa` : Mission 04.6-F2 — Fiabilisation RouterOS, révocation active sessions et gestion erreurs
  2. `4640f08` : Missions 04.6-D & 04.6-F1 — Provisionnement tickets, verrou `batch_sync` et protection anti-course
  3. `3eacb0b` : Mission 04.6-C — Gestion sécurisée des routeurs et abstraction MikroTik
  4. `6ad210a` : Mission 04.6-B — Socle cycle de vie des tickets et ventes automatiques
  5. `fb0845e` : Mission 04.5.2 — Fiabilisation des agrégations et tests dashboard
- **Modifications non commitées :** Aucune (`working tree clean`).
- **Fichiers non suivis (untracked) :**
  - `Mikhmon Server/` (dossier externe tiers non inclus dans le dépôt TikWiFi).

---

## 3. Inventaire exhaustif des Fonctionnalités

| Domaine | Fonctionnalité | Objectif Métier | Fichiers Clés | Routes API REST | Services & Repositories | Tests Associés | Dépendances Externes | Statut Réel |
|---|---|---|---|---|---|---|---|:---:|
| **Admin** | Supervision Overview | Vision consolidée en temps réel du parc (lots, tickets, finances, litiges) | `dashboard.service.ts`, `dashboard.controller.ts` | `GET /api/v1/admin/dashboard/overview` | `DashboardService`, `BatchRepo`, `TicketRepo`, `CommissionRepo`, `VendorRepo` | `api-admin-dashboard.test.ts` | Clerk | `IMPLEMENTED` |
| **Admin** | Supervision Financière | Analyse fine des encaissements, créances dues par vendeur et commissions | `dashboard.service.ts`, `dashboard.controller.ts` | `GET /api/v1/admin/dashboard/financials` | `DashboardService`, `BatchRepo`, `CommissionRepo`, `VendorRepo` | `api-admin-dashboard.test.ts` | Clerk | `IMPLEMENTED` |
| **Admin** | Supervision des Lots | Audit d'intégrité et détection de 7 anomalies d'état sur les lots | `dashboard.service.ts`, `dashboard.controller.ts` | `GET /api/v1/admin/dashboard/batches` | `DashboardService`, `BatchRepo`, `VendorRepo` | `api-admin-dashboard.test.ts` | Clerk | `IMPLEMENTED` |
| **Admin** | Supervision Litiges | Suivi centralisé des déclarations d'écarts de caisse et stock | `dashboard.service.ts`, `dashboard.controller.ts` | `GET /api/v1/admin/dashboard/discrepancies` | `DashboardService`, `BatchRepo`, `VendorRepo` | `api-admin-dashboard.test.ts` | Clerk | `IMPLEMENTED` |
| **Infra** | Zones Wi-Fi | Définition des zones de couverture géographique multi-tenant | `wifi-zone.service.ts`, `wifi-zone.controller.ts` | `GET, POST /api/v1/wifi-zones`, `GET, PATCH /api/v1/wifi-zones/:id` | `WifiZoneService`, `WifiZoneRepo`, `AuditLogRepo` | `api-batches-zones-vendors.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Infra** | Points de Vente | Rattachement commercial aux zones Wi-Fi avec isolation vendeur | `point-of-sale.service.ts`, `point-of-sale.controller.ts` | `GET, POST /api/v1/points-of-sale`, `GET, PATCH /api/v1/points-of-sale/:id` | `PointOfSaleService`, `PointOfSaleRepo`, `VendorRepo` | `api-plans-pos.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Infra** | Vendeurs | Création de comptes vendeurs, taux de commission et affectations POS | `vendor.service.ts`, `vendor.controller.ts` | `GET, POST /api/v1/vendors`, `GET, PATCH /api/v1/vendors/:id` | `VendorService`, `VendorRepo`, `PointOfSaleRepo`, `UniqueLockRepo` | `api-batches-zones-vendors.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Infra** | Routeurs MikroTik | Gestion du parc d'équipements, chiffrement AES-256-GCM et audit | `router.service.ts`, `router.controller.ts`, `router-crypto.utils.ts` | `GET, POST /api/v1/routers`, `GET, PATCH /api/v1/routers/:id`, `POST /api/v1/routers/:id/test-connection` | `RouterService`, `RouterRepo`, `AuditLogRepo`, `UniqueLockRepo`, `IMikrotikClientFactory` | `routers-mikrotik-04-6c.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Catalogue** | Forfaits Hotspot | Tarifs, durées, profils MikroTik, limites volume/débit, quotas | `plan.service.ts`, `plan.controller.ts` | `GET, POST /api/v1/plans`, `GET, PATCH /api/v1/plans/:id` | `PlanService`, `PlanRepo`, `AuditLogRepo`, `UniqueLockRepo` | `api-plans-pos.test.ts`, `domain-plans.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Création de Lot | Instanciation d'un lot avec règles de commission et POS cible | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches`, `GET /api/v1/batches`, `GET /api/v1/batches/:id` | `BatchService`, `BatchRepo`, `PlanRepo`, `PointOfSaleRepo` | `api-batches-zones-vendors.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Attribution Vendeur | Affectation sécurisée d'un lot à un vendeur habilité sur le POS | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/assign` | `BatchService`, `BatchRepo`, `BatchAssignmentRepo`, `VendorRepo` | `api-batches-zones-vendors.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Génération Tickets | Création sécurisée par chunks de 100, verrou `batch_generation`, format VC/VPC | `ticket.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/generate` | `TicketService`, `TicketRepo`, `BatchRepo`, `UniqueLockRepo` | `api-batch-generation.test.ts`, `domain-ticket-generation.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Consultation Tickets | Liste paginée des tickets d'un lot avec masquage sélectif des mots de passe | `ticket.service.ts`, `batch.controller.ts` | `GET /api/v1/batches/:id/tickets` | `TicketService`, `TicketRepo`, `BatchRepo` | `api-batch-generation.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Synchronisation MikroTik | Provisionnement déterministe avec verrou `batch_sync`, sticky router et P-01/P-07 | `ticket.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/sync` | `TicketService`, `RouterRepo`, `IMikrotikClientFactory`, `UniqueLockRepo` | `ticket-provisioning-04-6d.test.ts`, `mikrotik-sync-concurrency-04-6f1.test.ts`, `mikrotik-resilience-04-6f2.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Encaissements Physiques | Saisie des versements espèces, contrôle du solde dû, idempotence | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/collections` | `BatchService`, `BatchRepo`, `TransactionRunner`, `AuditLogRepo` | `api-accounting-lifecycle.test.ts`, `accounting-integrity-04-4e.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Retours d'Invendus | Restitution physique, mise en `disabled_on_router` et purge sessions actives | `batch.service.ts`, `ticket.service.ts` | `POST /api/v1/batches/:id/returns` | `BatchService`, `TicketService`, `TicketRepo`, `TransactionRunner` | `api-accounting-lifecycle.test.ts`, `mikrotik-resilience-04-6f2.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Gestion Écarts Caisse | Déclaration d'un litige financier ou stock par vendeur ou admin | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/discrepancies` | `BatchService`, `BatchRepo`, `AuditLogRepo` | `api-accounting-lifecycle.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Arbitrage Écarts | Approbation/Rejet par Super Admin et recalcul transactionnel du solde | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/discrepancies/:discrepancyId/resolve` | `BatchService`, `BatchRepo`, `TransactionRunner` | `api-accounting-lifecycle.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Rapprochement & Clôture | Contrôle du solde nul, calcul de la commission et passage à `closed` | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/reconcile` | `BatchService`, `BatchRepo`, `CommissionRepo`, `TransactionRunner` | `api-accounting-lifecycle.test.ts`, `accounting-integrity-04-4e2.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Lots** | Remboursements Vendeur | Remboursement d'avoir en cas de trop-perçu avec passage automatique à `settled` | `batch.service.ts`, `batch.controller.ts` | `POST /api/v1/batches/:id/refunds` | `BatchService`, `BatchRepo`, `TransactionRunner` | `api-accounting-lifecycle.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Commissions**| Versement Commission | Paiement partiel ou total au vendeur avec traçabilité et passage à `settled` | `batch.service.ts`, `commission.controller.ts` | `POST /api/v1/commissions/:id/payout` | `BatchService`, `CommissionRepo`, `TransactionRunner` | `api-accounting-lifecycle.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Commissions**| Détail Commission | Consultation détaillée des montants et versements par vendeur/admin | `commission.controller.ts` | `GET /api/v1/commissions/:id` | `CommissionRepo` | `api-accounting-lifecycle.test.ts` | Clerk, Firestore | `IMPLEMENTED` |
| **Tickets** | Vente en ligne directe | Création à la volée d'un ticket individuel suite à paiement électronique | `ticket.service.ts` (`generateOnlineTicket`) | *Aucune route HTTP* | `TicketService`, `TicketRepo`, `SaleRepo`, `PaymentRepo` | `ticket-lifecycle-04-6b.test.ts` | Firestore | `PARTIAL` |
| **Tickets** | Activation 1ère connexion | Transition `first_login`, horodatage d'activation et création de vente physique | `ticket.service.ts` (`recordTicketFirstLogin`) | *Aucune route HTTP* | `TicketService`, `TicketRepo`, `SaleRepo` | `ticket-lifecycle-04-6b.test.ts` | Firestore | `PARTIAL` |
| **Tickets** | Suivi de session active | Mise à jour des compteurs d'uptime et octets consommés | `ticket.service.ts` (`recordTicketSessionUpdate`) | *Aucune route HTTP* | `TicketService`, `TicketRepo` | `ticket-lifecycle-04-6b.test.ts` | Firestore | `PARTIAL` |
| **Tickets** | Expiration de ticket | Bascule en `expired` ou `exhausted` et coupure de session | `ticket.service.ts` (`expireOrExhaustTicket`) | *Aucune route HTTP* | `TicketService`, `TicketRepo`, `IMikrotikClient` | `ticket-lifecycle-04-6b.test.ts` | Firestore | `PARTIAL` |
| **Réseau** | Synchronisation Globale Routeur | Synchronisation en bloc de tous les tickets d'un routeur | `ticket.service.ts` (`synchronizeRouterTickets`) | *Aucune route HTTP* | `TicketService`, `RouterRepo`, `TicketRepo` | `mikrotik-resilience-04-6f2.test.ts` | Firestore | `PARTIAL` |
| **Réseau** | Webhook On-Login MikroTik | Endpoint recevant les notifications d'authentification du portail captif | *Non créé* | *Aucune route HTTP* | *Non implémenté* | *Aucun test* | RouterOS | `NOT_IMPLEMENTED` (Prévu 04.6-G) |
| **Réseau** | Réconciliation périodique | Tâche de fond périodique interrogeant `/ip/hotspot/active` sur les routeurs | *Non créé* | *Aucun worker* | *Non implémenté* | *Aucun test* | Cron / Scheduler | `NOT_IMPLEMENTED` (Prévu 04.6-G) |
| **Réseau** | WireGuard VPN | Tunnel chiffré site-à-site entre serveur TikWiFi et routeurs MikroTik | *Non créé* | *Aucune route HTTP* | *Aucun module* | *Aucun test* | WireGuard OS | `NOT_IMPLEMENTED` |
| **Paiements**| Passerelle MoneyFusion | Intégration API de paiement mobile money (Orange Money, MTN, Wave) | *Non créé* | *Aucune route HTTP* | *Aucun service* | *Aucun test* | MoneyFusion API | `DOCUMENTED_ONLY` |
| **Réseau** | MITM / Proxy d'interception | Interception de trafic utilisateur | *Non créé* | *Aucune route HTTP* | *Aucun module* | *Aucun test* | N/A | `NOT_IMPLEMENTED` (Hors périmètre) |

---

## 4. Audit Spécifique WireGuard / VPN

### 1. WireGuard est-il réellement implémenté ?
**NON.** WireGuard n'est pas implémenté dans le code source de TikWiFi. Il n'existe aucun module TypeScript, aucun wrapper Node.js, aucun script de configuration `wg0.conf`, ni aucun binaire WireGuard embarqué.

### 2. Peut-on actuellement établir un tunnel VPN ?
**NON.** Le projet ne dispose d'aucun mécanisme pour monter un tunnel VPN, négocier un handshake UDP, ou configurer des interfaces réseau sous Windows ou Linux.

### 3. Le backend sait-il identifier les routeurs accessibles par VPN ?
**PARTIELLEMENT au niveau déclaratif uniquement.**  
L'entité `RouterEntity` possède un attribut déclaratif `vpnConfig` (`vpnIp`, `publicKey`, `endpoint`, `port`, `lastHandshakeAt`), et un champ `notes`. Le backend enregistre ces métadonnées en base Firestore.  
Cependant, le backend **ne vérifie pas activement** l'état du tunnel VPN : il se contente d'utiliser le champ `ipAddress` et `apiPort` fournis pour solliciter le client MikroTik. Dans l'adaptateur de production `RouterOSBinaryClientAdapter`, un garde-fou explicite lève une exception `MikrotikUnreachableError` si un appel réel est tenté sans transport actif.

### 4. Existe-t-il une gestion des clés et des pairs ?
**NON.** Aucune commande de génération de clés asymétriques (`wg genkey`, `wg pubkey`), aucun échange automatique de clés avec RouterOS v7 (`/interface/wireguard/peers`), et aucune gestion de cycle de vie des clés (rotation, révocation) ne sont implémentés.

### 5. Quelles parties restent à développer pour WireGuard ?
1. **Infrastructure hôte :** Installation et configuration du service WireGuard sur le serveur hébergeant l'API TikWiFi (ou sidecar Docker).
2. **Génération sécurisée des configurations :** Générateur de configurations RouterOS v7 (`/interface wireguard add ...`, `/interface wireguard peers add ...`) à injecter sur les routeurs clients.
3. **KeepAlive & Traversée NAT :** Configuration de `persistent-keepalive = 25` pour maintenir les tunnels ouverts derrière les connexions 4G / Box locales sans IP publique fixe.
4. **Monitoring du VPN :** Tâche périodique vérifiant l'état des handshakes WireGuard pour mettre à jour le statut `online`/`offline` des routeurs.

---

## 5. Audit Spécifique MITM (Man-in-the-Middle)

### 1. Présence dans PROJECT.md
**AUCUNE.** Le terme "MITM", "Man-in-the-Middle", "interception de trafic" ou "proxy espion" n'apparaît **nulle part** dans `PROJECT.md` (v1.0 à v2.15).

### 2. Présence dans le code source et les routes
**AUCUNE.** Il n'existe aucun composant réseau, aucun proxy HTTP/HTTPS (type Squid, mitmproxy ou Burp), aucun module d'inspection de paquets ni aucune capture de trafic.  
La seule occurrence textuelle du mot "interception" trouvée dans tout le dépôt est un commentaire technique dans le test unitaire `api-batch-generation.test.ts:539` désignant l'espionnage d'un mock logiciel en mémoire : `// Interception du repository : faire échouer après 5 tickets enregistrés`.

### 3. Clarification de l'objectif métier dans le contexte Wi-Fi Hotspot
L'interception au sens malveillant (déchiffrement TLS, capture de mots de passe, vol de cookies) est **formellement interdite, illégale et étrangère aux objectifs de TikWiFi**.  
Dans l'écosystème MikroTik Hotspot, le seul concept réseau apparenté est la **redirection HTTP du portail captif** :
- Le routeur MikroTik intercepte les requêtes web non authentifiées (port 80) des clients Wi-Fi pour les rediriger automatiquement vers la page d'accueil de connexion (`hotspot-login.html` ou portail captif).
- Cette opération est gérée **exclusivement par le noyau RouterOS** via ses règles internes de firewall NAT et son *walled garden*. Le backend TikWiFi n'intervient jamais comme proxy de transit des données des utilisateurs finaux.

**Conclusion MITM :** Aucun développement MITM n'existe et aucun ne doit être réalisé. La distinction est parfaitement nette : TikWiFi est un système d'information de gestion commerciale et d'orchestration de configuration, non un équipement d'interception réseau.

---

## 6. Audit Approfondi des Modules Métier

### 6.1 Module Administration
- **Super Admin :** Rôle pleinement géré, fail-safe Clerk avec contrôle strict des rôles (`requireRole(['super_admin'])`).
- **Dashboard :** 4 endpoints dédiés opérationnels (`/overview`, `/financials`, `/batches`, `/discrepancies`). Algorithmes d'agrégation consolidés, zéro double comptage, détection déterministe d'anomalies de lots.
- **Vendeurs :** CRUD complet, verrous d'unicité sur `email` et `phone`, gestion des commissions individuelles, association obligatoire aux points de vente.
- **Points de Vente :** CRUD complet, association déterministe à une zone Wi-Fi, filtrage cloisonné pour les vendeurs.
- **Zones Wi-Fi :** CRUD complet, isolation multi-tenant, rattachement aux routeurs et points de vente.
- **Routeurs :** CRUD complet, chiffrement fort AES-256-GCM des mots de passe avec clé maîtresse 256 bits, test de connectivité unitaire.
- **Forfaits :** CRUD complet, contrôle des types de comptabilisation (`uptime_accumulated`, `calendar_continuous`), profils MikroTik, politique de vente physique/en ligne.

### 6.2 Module Tickets & Lots
- **Cycle complet des lots physiques :** Implémenté et blindé (Création $\rightarrow$ Attribution $\rightarrow$ Génération $\rightarrow$ Synchronisation $\rightarrow$ Encaissements $\rightarrow$ Retours $\rightarrow$ Rapprochement $\rightarrow$ Clôture).
- **Génération de tickets :** Robuste, par tranches de 100 tickets, verrou `batch_generation`, modes VC (code seul) et VPC (code + mot de passe).
- **Synchronisation MikroTik :** Fiabilisée par les missions 04.6-D, 04.6-F1 et 04.6-F2 (verrou `batch_sync`, sticky router, déconnexion active des sessions sur retour, normalisation numérique des durées, plafonnement historique, isolation des pannes).
- **Vente en ligne directe (Mode A) :** La logique existe dans `TicketService.generateOnlineTicket` avec création de `SaleEntity`, mais aucune route d'exposition publique ou de paiement direct n'est branchée.
- **Cycle de vie à l'usage :** `recordTicketFirstLogin`, `recordTicketSessionUpdate`, `expireOrExhaustTicket` sont codés et testés au niveau unitaire mais attendent le webhook de la Mission 04.6-G pour être stimulés par des événements réels.

### 6.3 Module Finances & Comptabilité
- **Intégrité financière :** Règle d'or respectée (aucun solde négatif, détection immédiate des surpaiements, recalcul transactionnel systématique des créances).
- **Encaissements :** Enregistrement traçable des paiements en espèces avec référence de reçu unique et idempotence.
- **Gestion des litiges :** Déclaration et arbitrage des écarts de caisse/tickets par le Super Admin avec impact direct sur la balance due.
- **Commissions :** Génération transactionnelle de l'entité `CommissionEntity` lors de la clôture du lot, gestion des acomptes et soldes avec déblocage sécurisé.
- **Remboursements :** Gestion des avoirs vendeurs en cas de trop-perçu ou retour massif.
- **Paiements en ligne :** Uniquement documentés (types Zod et schémas `PaymentEntity`), aucune passerelle bancaire/mobile money connectée.

### 6.4 Module Réseau
- **Abstraction RouterOS :** Interface `IMikrotikClient` complète (v6 et v7, profils, utilisateurs, sessions actives).
- **Simulateur en mémoire :** `InMemoryMikrotikSimulator` riche, simulant les temps de réponse, pannes réseau, rejets de commandes et hooks déterministes.
- **Adaptateur binaire réel :** `RouterOSBinaryClientAdapter` écrit, mais désactivé par sécurité tant que l'infrastructure réseau VPN n'est pas déployée en production.
- **Webhooks & Réconciliation :** Non implémentés (objet de la future Mission 04.6-G).

### 6.5 Module Authentification & Sécurité
- **Clerk :** Intégration conforme via `@clerk/express`. Si Clerk est absent, renvoie `503 Service Unavailable`.
- **RBAC :** Contrôle granulaire sur chaque route (`super_admin`, `vendor`, `client`).
- **Secrets :** Aucun mot de passe routeur stocké en clair ; chiffrement AES-256-GCM avec IV aléatoire et Salt 128 bits. Les DTOs d'API masquent systématiquement les mots de passe et hashs.
- **Audit Logs :** Enregistrement automatique de toutes les actions d'écriture dans `audit_logs`.
- **Idempotence & Concurrence :** Verrous transactionnels stricts (`unique_locks`) sur les opérations critiques.

---

## 7. Préparation du Frontend & Inventaire des 41 Endpoints REST

L'API REST v1 est accessible sous le préfixe `/api/v1` et compte **41 routes opérationnelles** réparties en 10 modules :

### 7.1 Santé & Diagnostic
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | État de santé du serveur, connexion Firebase et statut Clerk |

### 7.2 Routeurs MikroTik (`/api/v1/routers`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/routers` | `super_admin` | Liste paginée et filtrée des routeurs (sans secrets) |
| `GET` | `/api/v1/routers/:id` | `super_admin` | Consultation détaillée et sécurisée d'un routeur |
| `POST` | `/api/v1/routers` | `super_admin` | Enregistrement d'un routeur avec chiffrement immédiat |
| `PATCH`| `/api/v1/routers/:id` | `super_admin` | Mise à jour des métadonnées ou rotation des identifiants |
| `POST` | `/api/v1/routers/:id/test-connection` | `super_admin` | Test unitaire de connexion via `IMikrotikClient` |

### 7.3 Supervision Administrative (`/api/v1/admin/dashboard`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/dashboard/overview` | `super_admin` | Vue synthétique globale (KPIs, stocks, soldes, alertes) |
| `GET` | `/api/v1/admin/dashboard/financials` | `super_admin` | Tableau de bord financier (encaissements, créances vendeurs) |
| `GET` | `/api/v1/admin/dashboard/batches` | `super_admin` | Supervision du parc de lots et détection des anomalies |
| `GET` | `/api/v1/admin/dashboard/discrepancies` | `super_admin` | Supervision des litiges et écarts de caisse déclarés |

### 7.4 Forfaits Hotspot (`/api/v1/plans`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/plans` | `super_admin`, `vendor` | Catalogue des forfaits disponibles |
| `GET` | `/api/v1/plans/:id` | `super_admin`, `vendor` | Consultation d'un forfait par son identifiant |
| `POST` | `/api/v1/plans` | `super_admin` | Création d'un nouveau forfait tarifaire |
| `PATCH`| `/api/v1/plans/:id` | `super_admin` | Modification d'un forfait (prix, profil, limites) |

### 7.5 Points de Vente (`/api/v1/points-of-sale`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/points-of-sale` | `super_admin`, `vendor` | Liste des POS (filtrée selon les droits du vendeur) |
| `GET` | `/api/v1/points-of-sale/:id` | `super_admin`, `vendor` | Détail d'un POS avec isolation stricte vendeur |
| `POST` | `/api/v1/points-of-sale` | `super_admin` | Création d'un point de vente rattaché à une zone |
| `PATCH`| `/api/v1/points-of-sale/:id` | `super_admin` | Mise à jour des informations d'un point de vente |

### 7.6 Zones Wi-Fi (`/api/v1/wifi-zones`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/wifi-zones` | `super_admin`, `vendor` | Liste des zones Wi-Fi |
| `GET` | `/api/v1/wifi-zones/:id` | `super_admin`, `vendor` | Détail d'une zone Wi-Fi |
| `POST` | `/api/v1/wifi-zones` | `super_admin` | Création d'une zone Wi-Fi |
| `PATCH`| `/api/v1/wifi-zones/:id` | `super_admin` | Modification d'une zone Wi-Fi |

### 7.7 Vendeurs (`/api/v1/vendors`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/vendors` | `super_admin`, `vendor` | Liste des comptes vendeurs |
| `GET` | `/api/v1/vendors/:id` | `super_admin`, `vendor` | Profil détaillé d'un vendeur |
| `POST` | `/api/v1/vendors` | `super_admin` | Création d'un compte vendeur avec affectation POS |
| `PATCH`| `/api/v1/vendors/:id` | `super_admin` | Modification d'un compte vendeur (statut, commission) |

### 7.8 Lots Physiques & Tickets (`/api/v1/batches`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `POST` | `/api/v1/batches` | `super_admin` | Création d'un lot rattaché à un forfait et un POS |
| `GET` | `/api/v1/batches` | `super_admin`, `vendor` | Liste paginée des lots avec filtres de recherche |
| `GET` | `/api/v1/batches/:id` | `super_admin`, `vendor` | Consultation complète d'un lot et de ses compteurs |
| `GET` | `/api/v1/batches/:id/tickets` | `super_admin`, `vendor` | Consultation paginée des tickets du lot |
| `POST` | `/api/v1/batches/:id/assign` | `super_admin` | Attribution du lot à un vendeur |
| `POST` | `/api/v1/batches/:id/generate` | `super_admin` | Génération physique des codes tickets |
| `POST` | `/api/v1/batches/:id/sync` | `super_admin` | Déclenchement de la synchronisation MikroTik |
| `POST` | `/api/v1/batches/:id/collections` | `super_admin` | Enregistrement d'un encaissement espèces |
| `POST` | `/api/v1/batches/:id/returns` | `super_admin` | Déclaration d'invendus et révocation MikroTik |
| `POST` | `/api/v1/batches/:id/discrepancies` | `super_admin`, `vendor` | Déclaration d'un litige / écart de caisse |
| `POST` | `/api/v1/batches/:id/discrepancies/:discrepancyId/resolve` | `super_admin` | Résolution / arbitrage d'un litige |
| `POST` | `/api/v1/batches/:id/reconcile` | `super_admin` | Rapprochement financier et clôture du lot |
| `POST` | `/api/v1/batches/:id/refunds` | `super_admin` | Remboursement d'un avoir vendeur |

### 7.9 Commissions (`/api/v1/commissions`)
| Méthode | Route | Rôles Autorisés | Description |
|---|---|---|---|
| `GET` | `/api/v1/commissions/:id` | `super_admin`, `vendor` | Consultation détaillée d'une commission |
| `POST` | `/api/v1/commissions/:id/payout` | `super_admin` | Enregistrement du versement d'une commission |

---

## 8. Priorisation Recommandée pour le Frontend

Toutes les routes nécessaires à la gestion commerciale, administrative et financière sont **100% disponibles et prêtes à être consommées**.  
L'ordre de construction de l'interface utilisateur recommandé est le suivant :

```
┌────────────────────────────────────────────────────────┐
│ 1. Socle d'authentification Clerk (Login, Rôles, RBAC) │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 2. Dashboard Super Admin (Overview, Financials, KPIs)   │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 3. Paramétrage Référentiel : Zones Wi-Fi, POS, Forfaits│
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 4. Gestion des Vendeurs (Création, Affectations, Droits)│
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 5. Gestion des Lots & Tickets (Génération, Print, Sync)│
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 6. Cycle Financier : Encaissements, Retours, Clôtures  │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 7. Espace Vendeur Mobile-First (Mes Lots, Ventes, Écarts)│
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ 8. Gestion des Routeurs & Surveillance Réseau           │
└────────────────────────────────────────────────────────┘
```

---

## 9. Verdict Final de l'Audit

### A. PRÊT POUR LE FRONTEND (100% Opérationnel)
- Gestion complète des Zones Wi-Fi, Points de Vente, Forfaits et Vendeurs.
- Cycle de vie complet des lots de tickets physiques (Création, Attribution, Génération, Impression/Consultation, Synchronisation MikroTik, Encaissement, Retours, Écarts, Rapprochement, Commissions, Remboursements).
- Tableaux de bord de supervision Super Admin (Overview, Financials, Batches, Discrepancies).
- Gestion administrative sécurisée des Routeurs MikroTik (Enregistrement, Chiffrement AES-256-GCM, Tests de connectivité).
- Authentification Clerk et sécurité RBAC sur l'ensemble des 41 routes.

### B. À CORRIGER AVANT LE FRONTEND
- **AUCUNE ANOMALIE BLOQUANTE.**  
  Le backend est stable, cohérent, sans régression, avec 409 tests réussis sur 409 (28 suites de tests, 100% de succès) et zéro erreur TypeScript.

### C. À PLANIFIER APRÈS LE FRONTEND (Phase Réseau & Automatisations)
- **Mission 04.6-G :** Implémentation du webhook de notification réseau MikroTik (`on-login` / `on-logout`) et de la tâche d'arrière-plan de réconciliation périodique des sessions actives.
- **Déploiement WireGuard Réel :** Mise en place du démon WireGuard hôte et génération des scripts de peers pour les routeurs RouterOS physiques.
- **Passerelle de paiement en ligne :** Intégration de l'API MoneyFusion (ou opérateur Mobile Money) pour la vente directe de tickets en ligne.

### D. À CLARIFIER AVEC LE PRODUCT OWNER
- **Impression physique des tickets :** Définir le gabarit visuel souhaité pour l'impression des tickets depuis le frontend (format A4 pour imprimante de bureau ou rouleau thermique 58mm/80mm pour point de vente).
- **Processus de vente en ligne directe :** Confirmer le parcours utilisateur pour les clients achetant leur forfait directement sur le portail captif par Mobile Money (Orange/MTN/Wave) sans passer par un vendeur physique.

---

### Réponse définitive à la question de clôture :

> **Le backend TikWiFi peut-il être considéré comme suffisamment prêt pour commencer le frontend, sans engager une nouvelle série d'audits généraux ?**

### **OUI, ABSOLUMENT.**

Le backend TikWiFi dispose d'un périmètre d'API REST exceptionnellement solide, intègre et sécurisé pour l'ensemble des opérations commerciales, comptables et administratives.  
**Il est formellement recommandé de geler le périmètre backend et d'engager sans attendre la construction du Frontend TikWiFi.**

