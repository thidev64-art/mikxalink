# TikWiFi — Document de référence du projet

**Version :** 2.15 — Fiabilisation RouterOS, révocation, performances et gestion des erreurs (Post-Mission 04.6-F2)
**Statut :** Résilience et robustesse RouterOS validées :
1. **P-04 (Normalisation des durées RouterOS) :** Décodage et comparaison numérique en secondes des durées de validité RouterOS (`RouterOSProtocolCodec.parseRouterOSUptimeToSeconds`), reconnaissant comme strictement équivalentes les syntaxes RouterOS v6/v7 (`120m` == `2h` == `02:00:00`, `1440m` == `1d`), tout en détectant avec précision les réelles incompatibilités (`errorCode: 'MIKROTIK_USER_CONFLICT'`) et en rejetant les formats inconnus ou absents.
2. **P-05 (Révocation effective et isolation des pannes réseau) :** `RouterOSBinaryClientAdapter.disableHotspotUser` et `removeHotspotUser` interrogent et purgent activement `/ip/hotspot/active` par `.id` pour déconnecter immédiatement les sessions actives du ticket retourné (en ignorant avec résilience toute suppression concurrente `no such item`). Dans `revokeReturnedTicketsOnRouter`, détection des pannes d'accès (`MikrotikUnreachableError`, `MikrotikTimeoutError`, `MikrotikAuthenticationError`) et arrêt immédiat des sollicitations réseau répétées sur le routeur tombé (`failedRouters.has(router.id)`) : les tickets suivants sont basculés directement en `pending_disable` avec l'erreur canonique `MIKROTIK_UNREACHABLE` sans subir de timeout en cascade, puis repris intégralement lors du retour en ligne de l'équipement.
3. **P-06 (Performances et plafonnement de syncHistory) :** Plafonnement de l'historique embarqué `TicketEntity.syncHistory` aux 20 dernières tentatives (`.slice(-20)`) pour garantir la légèreté des documents Firestore, tout en maintenant le compteur cumulatif `syncAttempts` comme total réel inaltéré. Mise en cache locale des requêtes de points de vente (`posCache`) dans `synchronizeRouterTickets`.
4. **P-07 (Découplage réseau vs persistance Firestore) :** Isolation stricte des appels MikroTik et de la persistance Firestore `ticketRepo.update`. En cas de succès sur RouterOS mais de défaillance réseau/Firestore sur la persistance, qualification déterministe en `PERSISTENCE_ERROR`, non-marquage en `synced` sans incrimination injustifiée du routeur (qui reste `online`), et reprise ultérieure 100% idempotente sans doublon de compte MikroTik.
5. **P-08 (Câblage Express et protection des identifiants) :** Injection automatique par défaut des dépendances réseau (`FirestoreRouterRepository`, `FirestoreWifiZoneRepository`, `FirestorePointOfSaleRepository`, `RouterOSBinaryClientFactory`) dans `createBatchRouter()`, garantissant `ticketService.isNetworkSyncConfigured() === true` tout en conservant une instanciation à la demande sans rétention en cache mémoire des identifiants déchiffrés.
Suite complète de 28 fichiers de tests et 409 tests réussis (100% de succès).
**Document de référence principal pour Antigravity**

---

## 1. Vision du projet

TikWiFi est une plateforme web de gestion et d'automatisation d'une activité de vente d'accès Internet par Wi-Fi.

Elle doit permettre au propriétaire de gérer son activité depuis un tableau de bord centralisé, de réduire les déplacements physiques, d'automatiser la génération et la distribution des tickets Hotspot et de suivre les ventes, les paiements, les stocks, les vendeurs et les performances du réseau.

La plateforme doit prendre en charge les ventes physiques et les achats directs en ligne.

**Objectif principal :** centraliser les opérations commerciales et techniques dans une seule application, sans obliger le propriétaire à utiliser plusieurs interfaces pour les tâches quotidiennes.

TikWiFi est un véritable projet destiné à être utilisé en production. Il ne s'agit ni d'une simple démonstration ni d'un prototype reposant sur des données fictives.

## 2. Principes fondamentaux

Toutes les décisions de développement doivent respecter les principes suivants :

1. La sécurité des comptes, des paiements et des accès réseau est prioritaire.
2. Toutes les données métier doivent provenir de la base de données réelle ou de sources externes fiables.
3. Aucune fausse vente, aucun faux paiement et aucun faux ticket ne doivent être créés en production.
4. Une opération financière ne doit jamais être comptabilisée deux fois.
5. Toute opération sensible doit être traçable.
6. Les droits d'accès doivent être vérifiés côté serveur.
7. Les erreurs réseau, les paiements en attente et les opérations échouées doivent être gérés explicitement.
8. L'interface doit être claire, rapide, responsive et adaptée aux ordinateurs comme aux téléphones.
9. Les décisions métier déjà établies dans ce document ne doivent pas être modifiées sans validation du responsable du projet.
10. Les éléments encore indéterminés doivent être signalés avant leur implémentation définitive.

## 3. Les quatre espaces de la plateforme

### 3.1 Super Admin

Le Super Admin représente le propriétaire de l'activité.

Il doit pouvoir :

- Consulter les statistiques générales et les indicateurs financiers.
- Gérer les routeurs, les zones Wi-Fi et les points de vente.
- Créer, modifier et désactiver les comptes vendeurs.
- Configurer les forfaits Hotspot et les tarifs.
- Générer des tickets individuellement ou par lots.
- Imprimer des tickets personnalisés.
- Attribuer des lots à des points de vente.
- Suivre les paiements, les ventes, les commissions et les stocks de tickets.
- Consulter les utilisateurs connectés lorsque les informations réseau sont disponibles.
- Surveiller l'état des routeurs et consulter les incidents.
- Configurer les règles de commission.
- Consulter l'historique des opérations sensibles.
- Gérer les paramètres généraux de la plateforme.

Les actions administratives doivent être protégées par des autorisations serveur appropriées.

### 3.2 Espace vendeur

Chaque vendeur dispose d'un espace personnel limité à ses propres données.

Il doit pouvoir :

- Consulter les forfaits et les conditions d'achat des lots.
- Commander un lot de tickets.
- Payer le lot avant sa remise.
- Consulter les lots qui lui ont été attribués.
- Consulter les tickets de son stock et leur état connu.
- Consulter ses achats, ses ventes connues et ses commissions.
- Consulter son historique et ses notifications.

Un vendeur ne doit jamais pouvoir consulter ou modifier les données privées d'un autre vendeur.

Aucun crédit de tickets n'est accordé dans le fonctionnement normal : le paiement du lot doit être confirmé avant sa remise.

### 3.3 Portail captif et espace client

Ces deux interfaces ont des fonctions différentes et doivent être conçues en conséquence.

**A. Portail captif Wi-Fi**

Le portail captif est la page que voit le client lorsqu'il se connecte à un réseau Wi-Fi géré par TikWiFi.

Il doit permettre de :

- Saisir un ticket physique déjà acheté.
- Saisir le mot de passe éventuel du ticket.
- Demander la connexion au Hotspot.
- Accéder à une option d'achat d'accès Internet, si le réseau et la configuration le permettent.
- Accéder à un lien vers l'espace client.

La connexion ne doit être considérée comme réussie qu'après confirmation par le système Hotspot.

**B. Achat en ligne**

Le client doit pouvoir consulter les forfaits disponibles, choisir une offre, payer par un moyen de paiement pris en charge et recevoir son ticket après confirmation fiable du paiement.

Le client doit également pouvoir acheter un ticket et le conserver pour une utilisation ultérieure.

L'achat ne déclenche pas automatiquement la consommation du forfait. Le ticket est utilisé séparément pour se connecter au réseau.

**C. Espace client**

La création d'un compte est facultative pour l'utilisation d'un ticket physique.

Les clients disposant d'un compte peuvent retrouver les achats associés à leur compte, leurs tickets non utilisés et leur historique.

L'achat sans compte doit également être possible lorsque le parcours de paiement le permet. Un mécanisme sécurisé de récupération de commande doit alors être prévu, sans exposer les tickets à des tiers.

Ne collecter que les informations personnelles nécessaires au fonctionnement du service.

### 3.4 Couche de gestion réseau

Cette couche assure la communication entre le backend TikWiFi et les équipements Hotspot.

Elle doit permettre progressivement :

- La connexion sécurisée aux routeurs pris en charge.
- La création et la gestion des profils Hotspot.
- La génération et la gestion des utilisateurs Hotspot.
- La consultation des sessions actives.
- Le suivi des premières connexions et des expirations lorsque les données disponibles le permettent.
- La surveillance de la disponibilité des routeurs.
- La remontée des événements et des erreurs.
- La vérification des résultats des opérations demandées.

La logique réseau doit rester séparée des interfaces utilisateur.

Les identifiants d'administration des routeurs ne doivent jamais être exposés au navigateur.

## 4. Concepts métier essentiels

TikWiFi doit distinguer les concepts suivants :

- **Routeur :** équipement réseau géré par la plateforme.
- **Zone Wi-Fi :** zone géographique ou réseau proposé aux clients.
- **Point de vente :** emplacement commercial où les tickets sont distribués ou revendus.
- **Vendeur :** personne autorisée à gérer un point de vente.
- **Forfait :** offre d'accès Internet avec prix, durée et règles d'utilisation.
- **Ticket :** identifiant Hotspot unique, accompagné éventuellement d'un mot de passe.
- **Lot :** ensemble de tickets générés pour une opération donnée.
- **Attribution :** association d'un lot à un point de vente.
- **Vente :** opération commerciale identifiée et historisée.
- **Paiement :** transaction financière et son état de confirmation.
- **Commission :** montant acquis selon une règle commerciale définie.
- **Événement réseau :** information remontée par un équipement ou le système Hotspot.

Ces concepts ne constituent pas encore un schéma de base de données définitif. Leur modélisation doit être proposée puis vérifiée avant toute implémentation importante.

## 5. Règles relatives aux tickets

Chaque ticket doit disposer d'un identifiant unique et d'un état clairement défini.

Le système doit distinguer, au minimum, les tickets disponibles, attribués, utilisés, expirés, désactivés et les autres états nécessaires au fonctionnement réel.

Chaque ticket doit conserver les informations nécessaires pour connaître son forfait, son lot, son point de vente d'origine et son système Hotspot d'authentification.

Tout lot physique doit obligatoirement être créé pour un point de vente valide et actif (Mission 04.3C-2). Aucun lot physique ne peut être créé sans point de vente. Chaque ticket physique hérite de manière strictement immuable du point de vente d'origine (`originPointOfSaleId`) dès sa génération. Une réaffectation ultérieure du lot ne modifie jamais le point de vente d'origine des tickets.

Le nom du point de vente peut figurer sur les tickets imprimés.

Un ticket utilisé dans une autre zone du même système d'authentification conserve son rattachement comptable d'origine. Le routeur ayant observé la connexion ne détermine pas à lui seul le point de vente responsable du ticket.

Le système doit distinguer :

- La génération du ticket.
- Son attribution à un point de vente.
- Sa première connexion.
- Son expiration.
- Sa vente lorsqu'elle est connue.
- Sa désactivation ou son annulation.

Une première connexion observée par le routeur ne prouve pas qu'un vendeur a encaissé le paiement du client. De même, un ticket inutilisé ne doit pas être automatiquement considéré comme invendu, perdu ou frauduleux.

La règle de calcul de la durée effective d'un forfait, notamment la différence entre temps écoulé et temps cumulé de connexion, reste à définir avant son implémentation définitive.

## 6. Les deux modes de vente officiels

### Mode A — Vente directe en ligne

Le client choisit un forfait et effectue son paiement.

Le backend doit :

1. Identifier la commande et son montant réel.
2. Initier le paiement auprès du prestataire.
3. Vérifier la confirmation par une source serveur fiable.
4. Contrôler le montant, la référence et l'état de la transaction.
5. Enregistrer le paiement confirmé.
6. Délivrer le ticket une seule fois.
7. Permettre au client de retrouver sa commande.

Un retour du navigateur ou une simple page de succès ne suffit pas à confirmer un paiement.

Les fonds sont destinés au propriétaire selon la configuration réelle du prestataire de paiement.

### Mode B — Vente physique par lot

Le vendeur achète un lot destiné à son point de vente.

Le fonctionnement est le suivant :

1. Le vendeur demande un lot.
2. Le système calcule son prix.
3. Le vendeur paie le montant demandé.
4. Le paiement est confirmé.
5. Le lot est validé et attribué.
6. Le vendeur revend les tickets aux clients, généralement en espèces.
7. Les utilisations des tickets sont suivies à partir des événements Hotspot disponibles.

Le vendeur paie le lot avant de recevoir les tickets. Il n'existe pas de crédit automatique dans le fonctionnement normal.

Le prix payé pour le lot est une recette commerciale du propriétaire. Les sommes encaissées ensuite par le vendeur auprès des clients ne constituent pas une seconde recette du propriétaire pour ce même lot.

La plateforme doit éviter toute double comptabilisation entre achat du lot, revente, utilisation et commissions.

### 6.1 Contrat d'Automatisation de la Vente Physique (Première Connexion Hotspot)

Dans le modèle TikWiFi, la vendeuse n'a pas à déclarer manuellement chaque ticket vendu en caisse. La plateforme utilise l'événement de première connexion réseau pour matérialiser la vente commerciale :

1. **Déclencheur automatique :** La première connexion Hotspot réussie d'un ticket physique (`firstLoginAt !== null` observé par le système Hotspot / webhook / polling) déclenche l'enregistrement serveur idempotent de sa vente.
2. **Idempotence absolue :** Une seule première connexion déclenche exactement une seule vente (`SaleEntity` avec `saleType: 'vendor_batch_cash'`, `pointOfSaleId: ticket.originPointOfSaleId`, `batchId: ticket.batchId`, `ticketId: ticket.id`). Les connexions et reconnexions subséquentes ne créent aucune nouvelle vente.
3. **Séparation stricte des événements métier :**
   - **Connexion réseau :** Événement technique MikroTik (`firstLoginAt`, `lastSeenAt`, `macAddress`, consommation d'uptime).
   - **Vente comptable :** Enregistrement de la vente au prix nominal du forfait associé.
   - **Encaissement financier :** Remise physique des fonds par la vendeuse au Super Admin (`recordBatchCollection`).
   - **Commission :** Exigible et liquidée lors de la réconciliation et clôture du lot (`reconcileAndCloseBatch`).
4. **Immutabilité de la provenance :** La vente est toujours imputée au point de vente d'origine du ticket (`originPointOfSaleId`), même si la connexion est observée sur un routeur tiers partageant le même système d'authentification.

### 6.2 Contrat de la Vente Directe en Ligne (Mode A)

- **Flux autonome et étanche :** Les tickets achetés en ligne sont générés avec `originType: 'online_direct'`, `batchId: null` et `originPointOfSaleId: null`. Ils n'appartiennent à aucun lot physique et ne consomment pas le stock des points de vente.
- **Rémunération :** Les ventes en ligne ne génèrent aucune commission vendeur automatique. Les fonds sont directement perçus par le Super Admin via la passerelle de paiement.
- **Confirmation serveur obligatoire :** Aucun code ticket n'est délivré au client avant confirmation serveur et vérification cryptographique de la transaction (`PaymentEntity.status === 'succeeded'`).

## 7. Commissions et comptabilité

Le Super Admin doit pouvoir modifier les règles de commission depuis les paramètres autorisés.

Exemple de travail, non définitif : une commission de 2 000 FCFA pour un lot de référence de 100 tickets vendus à 100 FCFA chacun.

Cet exemple ne constitue pas un barème permanent et ne signifie pas que la commission est mensuelle ou nécessairement calculée ticket par ticket.

La règle exacte d'acquisition de la commission — attribution du lot, vente constatée ou autre événement — reste à définir avant son implémentation définitive.

Chaque règle doit préciser son mode de calcul et son événement déclencheur.

Une modification de barème ne doit pas changer rétroactivement les commissions déjà acquises.

La plateforme doit distinguer les ventes, les paiements, les frais de transaction, les commissions, les remboursements, les dettes éventuelles et les fonds réellement reçus.

Les soldes affichés doivent être calculés à partir d'opérations financières historisées, et non de modifications arbitraires d'un simple champ de solde.

### 7.1 Nouveau Modèle d'Équilibre Financier et Retours après Paiement (Mission 04.4-E.2)

Suite à l'audit 04.4-E.1 et à la Mission 04.4-E.2, le modèle financier des lots physiques a été refondu pour intégrer rigoureusement les retours de tickets après encaissement total ou partiel :

1. **Formules d'équilibre financier :**
   $\text{effectiveRequiredNominalXOF} = \max(0, \text{totalNominalValueXOF} - \text{discrepancyAmountXOF})$
   $\text{balance} = \text{collectedAmountXOF} - \text{effectiveRequiredNominalXOF}$
   - Si $\text{balance} < 0$ : $\text{dueAmountXOF} = -\text{balance}$, $\text{refundDueAmountXOF} = 0$.
   - Si $\text{balance} \ge 0$ : $\text{dueAmountXOF} = 0$, $\text{refundDueAmountXOF} = \text{balance}$.

2. **Acceptation systématique des retours post-paiement :**
   - Un retour physique d'invendus est **toujours accepté**, y compris lorsque le lot a déjà été intégralement payé (\(\text{dueAmountXOF} === 0\)).
   - La contrainte restrictive erronée \(\text{returnedValueXOF} > \text{dueAmountXOF}\) est définitivement supprimée.
   - \(\text{collectedAmountXOF}\) demeure strictement inaltérable et conserve la réalité historique des encaissements physiques réalisés.
   - Tout excédent perçu suite à la réduction de la valeur nominale exigible est automatiquement crédité comme somme à restituer au vendeur (\(\text{refundDueAmountXOF}\)).

3. **Traçabilité des avoirs et règlements vendeurs (recordBatchRefund) :**
   - L'entité \(\text{TicketBatchEntity}\) intègre les champs \(\text{refundDueAmountXOF}\), \(\text{refundPaidAmountXOF}\) et \(\text{refundHistory: BatchRefundRecord[]}\).
   - Le Super Admin enregistre le versement de l'avoir ou le remboursement via \(\text{recordBatchRefund}\), protégé par le verrou d'unicité durable \(\text{refund_reference}\) (anti-rejeu).
   - Un lot prépayé ayant fait l'objet de retours ne peut être clôturé au statut \(\text{'settled'}\) que si l'intégralité de l'avoir vendeur a été reversée (\(\text{refundPaidAmountXOF} \ge \text{refundDueAmountXOF}\)) et que la réconciliation financière est soldée.

4. **Identification nominative obligatoire des tickets retournés :**
   - La méthode \(\text{returnUnsoldTickets}\) exige formellement \(\text{ticketIds}\) ou \(\text{ticketCodes}\) (plafonné à 200 tickets par opération pour respecter les limites des transactions Firestore).
   - Toute demande ne fournissant qu'un \(\text{returnedCount}\) sans identifiants est strictement rejetée (suppression définitive de tout découpage arbitraire \(\text{slice(0, count)}\)).
   - Chaque ticket fait l'objet d'une validation unitaire transactionnelle (appartenance au lot, respect du point de vente d'origine, statut éligible \(\text{available}\) ou \(\text{assigned}\), absence totale d'utilisation \(\text{firstLoginAt === null}\)).
   - Chaque ticket retourné est atomiquement basculé à l'état \(\text{'disabled'}\).

5. **Cycle de vie et décision explicite sur les déclarations d'écarts :**
   - Les déclarations d'écarts (pertes, avaries, vols) ont un statut initial \(\text{'pending'}\).
   - Le Super Admin prend une décision formelle via \(\text{resolveDiscrepancy}\) : \(\text{'approved'}\) ou \(\text{'rejected'}\).
   - Seuls les écarts \(\text{'approved'}\) modifient \(\text{discrepancyAmountXOF}\) et réajustent les soldes restants dus ou les avoirs à restituer.
   - Les écarts \(\text{'rejected'}\) sont tracés mais n'ont aucun impact financier sur le lot.
   - La clôture d'un lot (\(\text{reconcileAndCloseBatch}\)) est formellement bloquée tant qu'une déclaration d'écart est au statut \(\text{'pending'}\).
   - Il est formellement interdit de modifier une déclaration d'écart sur un lot déjà clôturé (\(\text{'closed'}\) ou \(\text{'settled'}\)).

6. **Transactions Firestore et isolation :**
   - Toutes les opérations critiques (\(\text{recordBatchCollection}\), \(\text{returnUnsoldTickets}\), \(\text{declareDiscrepancy}\), \(\text{resolveDiscrepancy}\), \(\text{recordBatchRefund}\), \(\text{reconcileAndCloseBatch}\), \(\text{payoutCommission}\)) respectent rigoureusement le principe \(\text{reads-before-writes}\) au sein de \(\text{executeTx}\).
   - Les dépôts Firestore (\(\text{FirestoreTicketRepository}\), \(\text{BaseFirestoreRepository}\)) propagent le contexte \(\text{tx}\) sur l'ensemble des lectures par index.
   - En environnement de production (\(\text{NODE_ENV === 'production'}\)), l'absence de \(\text{transactionRunner}\) lève immédiatement une exception bloquante \(\text{InternalServerError}\) pour interdire tout mode dégradé silencieux non atomique.

## 8. Paiements

MoneyFusion est le prestataire de paiement envisagé pour les achats en ligne, sous réserve de vérifier les fonctionnalités réellement disponibles dans le compte utilisé.

Le système doit gérer les paiements en attente, confirmés, échoués, annulés et remboursés lorsque le prestataire prend en charge ces états.

Les notifications du prestataire doivent être vérifiées côté serveur.

Les références de transaction doivent être uniques et les traitements idempotents : recevoir plusieurs fois la même notification ne doit pas délivrer plusieurs tickets ni enregistrer plusieurs paiements.

Aucun ticket acheté en ligne ne doit être délivré sans confirmation fiable du paiement.

La disponibilité du reversement direct au propriétaire, les frais de transaction et les modalités exactes de règlement doivent être vérifiés avant de finaliser la configuration commerciale.

## 9. Sécurité et confidentialité

Les exigences suivantes sont obligatoires :

- Contrôle des rôles et permissions côté serveur.
- Isolation stricte des données des vendeurs.
- Protection des données personnelles des clients.
- Protection des secrets et identifiants réseau.
- Vérification serveur des paiements.
- Journalisation des opérations financières et des modifications sensibles.
- Prévention des doubles traitements et des accès non autorisés.
- Validation des entrées utilisateur.
- Gestion explicite des erreurs.
- Protection contre la divulgation des tickets et des informations de commande.
- Aucun secret dans le frontend ou dans le dépôt Git.

Le navigateur ne doit jamais pouvoir ordonner directement une opération privilégiée sur un routeur.

Les opérations sensibles doivent être attribuables à un acteur, à une date et à une référence d'opération.

## 10. Principes techniques

Le projet doit conserver une architecture modulaire, testable et adaptée à son évolution.

Les technologies déjà envisagées sont :

- Frontend : React et TypeScript.
- Backend : Node.js, Express et TypeScript.
- Base de données : Firebase Firestore.
- Authentification : solution adaptée aux rôles et aux espaces utilisateurs.
- Stockage de fichiers : service sécurisé compatible avec les besoins de la plateforme.
- Paiement : intégration MoneyFusion à valider.
- Réseau : couche d'intégration serveur dédiée aux équipements Hotspot.

Ces choix doivent être confirmés par un examen de l'environnement disponible avant l'initialisation technique.

Le projet doit utiliser une source de données réelle cohérente. Ne pas introduire de base de données fictive, de mode mock ou de repli silencieux en mémoire pour faire croire qu'une fonctionnalité fonctionne.

Les secrets locaux doivent être protégés par des variables d'environnement et exclus du contrôle de version.

Les environnements de développement et de production doivent être distingués dans leur configuration, tout en respectant la stratégie de données choisie et sans créer de base fictive de substitution.

## 11. Interface et expérience utilisateur

L'interface doit être professionnelle, lisible et responsive.

Les quatre espaces doivent être clairement séparés et présenter uniquement les fonctions autorisées à chaque rôle.

Les tableaux de bord doivent privilégier les informations utiles à la prise de décision plutôt que des graphiques décoratifs.

Chaque opération doit fournir un état compréhensible : chargement, réussite confirmée, échec ou attente.

Les actions importantes doivent demander une confirmation lorsque cela est nécessaire.

L'interface ne doit pas afficher de données fictives pour remplir les tableaux ou les statistiques.

## 12. Compatibilité réseau

Le projet doit viser une compatibilité avec RouterOS 6 et RouterOS 7, sous réserve des capacités réelles des équipements et de leurs configurations.

La compatibilité doit être vérifiée par des tests ciblés avant d'affirmer qu'une opération est prise en charge.

La mise à niveau des routeurs ne doit jamais être déclenchée automatiquement par TikWiFi.

La stratégie technique définitive de connexion aux routeurs sera précisée au cours des missions techniques, sans modifier les règles métier de ce document.

## 13. Méthode de développement

Le développement doit se faire par étapes contrôlées.

Pour chaque mission :

1. Examiner le code et l'environnement existants avant toute modification.
2. Identifier les dépendances et les risques.
3. Proposer une modification limitée au périmètre convenu.
4. Implémenter la fonctionnalité.
5. Exécuter les tests appropriés.
6. Vérifier les résultats et signaler les limites restantes.
7. Mettre à jour la documentation si nécessaire.

Ne pas déclarer une fonctionnalité terminée uniquement parce que le code a été écrit.

Une fonctionnalité est considérée comme validée lorsque son fonctionnement a été vérifié avec des tests adaptés et, lorsque cela est nécessaire, avec un équipement ou un service réel.

Antigravity doit expliquer clairement toute décision technique importante et ne doit pas inventer les résultats des tests.

Aucune modification majeure du périmètre ne doit être entreprise sans validation préalable.

## 14. Périmètre initial

Les premières priorités fonctionnelles sont :

1. Initialiser proprement le projet et sa structure.
2. Mettre en place la configuration, la base de données et l'authentification.
3. Définir les rôles et les permissions.
4. Créer les fondations des espaces Super Admin, vendeur et client.
5. Concevoir la gestion des forfaits, des tickets et des lots.
6. Préparer la couche de paiement.
7. Préparer l'intégration Hotspot.
8. Développer progressivement les opérations commerciales et les rapports.

L'ordre précis sera établi dans une feuille de route validée avant les implémentations successives.

## 15. Points métier encore à trancher

Les éléments suivants ne doivent pas être inventés silencieusement :

- Durée exacte et règles d'expiration des forfaits.
- Barème et événement déclencheur des commissions.
- Politique de remboursement et d'annulation des tickets.
- Règles exactes de récupération des commandes sans compte.
- Modalités et frais de reversement du prestataire de paiement.
- Comportement attendu lorsque plusieurs routeurs ou zones partagent ou ne partagent pas l'authentification.
- Règles de stock et de régularisation des tickets inutilisés.
- Conditions de disponibilité des achats en ligne sur chaque portail captif.

Antigravity doit présenter les questions métier bloquantes avant de figer leur implémentation. Les choix techniques réversibles peuvent être proposés avec leurs justifications.

---

## 16. Exigence prioritaire : création de tickets à distance

### Problème à résoudre

Actuellement, le propriétaire doit se déplacer physiquement jusqu'à certains équipements MikroTik pour accéder à leur interface et créer les tickets Hotspot destinés aux points de vente. Ces déplacements prennent du temps et compliquent la gestion de l'activité.

L'objectif majeur de TikWiFi est de supprimer ces déplacements pour les opérations courantes de gestion des tickets.

### Fonctionnement attendu

Depuis son ordinateur ou son téléphone, le Super Admin doit pouvoir :

1. Ouvrir TikWiFi depuis n'importe quel endroit disposant d'une connexion Internet.
2. Choisir le point de vente concerné.
3. Sélectionner le forfait et le nombre de tickets à créer.
4. Lancer la génération à distance.
5. Laisser le backend communiquer de manière sécurisée avec le système Hotspot concerné.
6. Recevoir un résultat vérifiable : opération réussie, partiellement réussie ou échouée.
7. Consulter, attribuer et imprimer les tickets créés sans se déplacer jusqu'au routeur.

### Connectivité sécurisée

Les routeurs ne doivent pas être supposés accessibles directement depuis Internet.

La conception doit prévoir une solution d'accès distant sécurisé, en étudiant notamment WireGuard et, si nécessaire, une architecture avec un agent réseau.

La solution retenue doit tenir compte des versions RouterOS, de la configuration réseau, de la connectivité Internet du site et des capacités réelles des équipements.

Les interfaces d'administration des routeurs ne doivent pas être exposées publiquement pour faciliter le développement.

### Fiabilité obligatoire

TikWiFi doit vérifier le résultat réel de chaque opération sur le système Hotspot avant de déclarer les tickets créés.

Si la connexion au routeur échoue, la plateforme doit afficher clairement l'erreur et permettre une reprise contrôlée.

Une interruption ou une nouvelle tentative ne doit pas créer silencieusement des tickets en double.

La plateforme doit conserver une trace de la demande, du routeur cible, du résultat confirmé et des éventuelles erreurs.

### Priorité produit

La création de tickets à distance est une exigence centrale de la V1, et non une amélioration facultative à reporter à une version ultérieure.

Le projet ne peut pas être considéré comme ayant résolu le problème principal tant que cette opération n'a pas été testée avec un vrai MikroTik distant.


## 17. Stack technique officielle

### 17.1 Technologies retenues

- **Langage :** TypeScript.
- **Runtime backend :** Node.js.
- **Framework backend :** Express.
- **Style d'API :** API REST versionnée.
- **Base de données :** Firebase Firestore.
- **Authentification :** Clerk, pour le frontend et le backend.
- **Connectivité distante :** WireGuard VPN pour sécuriser l'accès réseau aux MikroTik.
- **Frontend prévu ultérieurement :** React avec TypeScript.
- **Tests backend :** framework de test compatible avec TypeScript, à sélectionner lors de l'initialisation.

### 17.2 Architecture générale

Le backend est la priorité actuelle du développement.

Il sera responsable de l'authentification des requêtes, des autorisations, des règles métier, de l'accès à Firestore, de la gestion des paiements et des communications sécurisées avec les équipements réseau.

Les interfaces clientes ne doivent jamais accéder directement aux interfaces d'administration des routeurs ni exécuter des opérations financières privilégiées.

L'accès à Firestore doit passer par une couche de services et de dépôts adaptée, afin de séparer les règles métier du stockage.

### 17.3 Exigences de sécurité

- Vérifier les jetons Clerk côté serveur.
- Vérifier les rôles et les autorisations pour chaque opération protégée.
- Utiliser Firebase Admin SDK côté backend pour les accès privilégiés à Firestore.
- Conserver les secrets dans des variables d'environnement ou dans un gestionnaire de secrets adapté.
- Ne jamais versionner les clés privées, les fichiers de comptes de service ou les secrets.
- Valider les entrées et les données reçues par l'API.
- Centraliser la gestion des erreurs et les journaux utiles à l'exploitation.
- Protéger les routes contre les accès non autorisés et les abus.
- Ne jamais exposer publiquement les services d'administration MikroTik.

### 17.4 Principes d'implémentation

- Utiliser TypeScript avec une configuration stricte.
- Séparer routes, contrôleurs, services métier, accès aux données et intégrations externes.
- Versionner les routes API, par exemple sous `/api/v1`.
- Documenter les endpoints au fur et à mesure de leur création.
- Prévoir des tests automatisés pour les règles métier et les opérations critiques.
- Ne pas utiliser de base de données fictive ni de repli silencieux en mémoire.
- Ne pas intégrer WireGuard en supposant que le tunnel est déjà opérationnel : sa configuration réelle sera vérifiée lors de la mission réseau.
- Ne pas commencer le frontend avant validation des fondations du backend.

### 17.5 Règle de validation

Toute nouvelle dépendance, décision d'architecture ou modification de la stack doit être justifiée et documentée.

La première mission consiste uniquement à initialiser et vérifier les fondations du backend. Elle ne doit pas implémenter toutes les fonctionnalités métier.

Aucune fonctionnalité ne doit être déclarée opérationnelle sans vérification adaptée.

## 18. État d'avancement des tests et validation

Suite à la **MISSION 04.6-D** (Provisionnement des tickets et synchronisation MikroTik) :

- **Couverture de tests :** 26 fichiers de tests, **383 tests unitaires et d'intégration réussis** (0 échec, 100% de réussite).
  - Validation exhaustive de la nouvelle suite dédiée `ticket-provisioning-04-6d.test.ts` (18 scénarios obligatoires : provisionnement complet d'un lot sur routeur simulé, modes `vc` et `up`, création automatique du profil Hotspot, respect des limites `limitUptime`/`limitBytesTotal`/`comment` du `planSnapshot`, refus d'un routeur non associé à la zone du lot, interruption à 30 tickets sur un lot de 100, reprise après coupure et complétion des 70 restants, absence de doublons sur le routeur après reprise, détection d'un utilisateur existant incompatible en `sync_error`, retour d'un ticket invendu avec passage à `disabled_on_router`, suppression de session active lors du retour, retour lorsque le routeur est indisponible avec maintien en `pending_disable`, reprise ultérieure de `pending_disable`, priorité stricte des `pending_disable` sur les `pending_create`, relance manuelle Super Admin via `POST /api/v1/batches/:id/sync` et `synchronizeRouterTickets`, refus `403 Forbidden` pour un vendeur, et absence totale de secrets et de connexions réseau réelles).
  - Préservation intégrale des 365 tests existants (missions 04.1 à 04.6-C).
- **TypeScript :** `tsc --noEmit` exécuté avec 0 erreur (`npm run typecheck`).
- **Build :** `npm run build` (`rimraf dist && tsc`) validé et propre.
- **Provisionnement et synchronisation MikroTik (Mission 04.6-D) :**
  - **Cartographie et validation relationnelle (`resolveTargetRouterForBatch`) :** Chaîne de rattachement vérifiée systématiquement : `TicketBatchEntity.pointOfSaleId -> PointOfSaleEntity.zoneId -> WifiZoneEntity <-> RouterEntity.zoneIds`. Tout routeur non associé à la zone Wi-Fi du point de vente d'origine du lot est rejeté (`400 BadRequestError`). Si plusieurs routeurs couvrent une même zone, sélection déterministe d'un routeur primaire unique (priorité au statut `online`, puis ordre dans `zone.routerIds`, puis identifiant lexicographique) afin d'éviter toute duplication de provisionnement.
  - **Séparation stricte Statut Métier vs État Réseau (`TicketSyncStatus`) :**
    - Statut métier (`status: TicketStatus`) : `available`, `assigned`, `sold`, `active`, `exhausted`, `expired`, `disabled`. Un ticket provisionné (`synced`) reste `available` tant qu'aucune première connexion n'a été observée.
    - État réseau (`syncStatus: TicketSyncStatus`) : `pending_create` (initial), `synced` (confirmé par le connecteur MikroTik), `pending_disable` (retour commercial enregistré en attente de révocation routeur), `disabled_on_router` (désactivation confirmée sur le routeur), `sync_error` (erreur réseau ou conflit d'attributs).
    - Métadonnées de traçabilité sur `TicketEntity` : `targetRouterId`, `provisionedRouterId`, `lastSyncedAt`, `syncAttempts`, `lastSyncError`, `syncHistory` (`TicketSyncAttemptRecord[]`), expurgées de tout secret ou mot de passe.
  - **Idempotence et reprise après coupure :** Vérification préalable via `listHotspotUsers()`. Si un utilisateur portant `ticket.code` existe déjà avec le profil `mikrotikProfile`, l'état actif, les limites et le commentaire technique `tikwifi:ticket=<id>;batch=<batchId>;pos=<posId>` compatibles, le ticket est marqué `synced` sans second appel à `createHotspotUser`. En cas d'utilisateur existant incompatible (profil ou commentaire étranger), le ticket est marqué `sync_error` (`MIKROTIK_USER_CONFLICT`) sans écrasement. En cas de coupure réseau en cours de lot (ex: au 30e ticket sur 100), les tickets déjà créés restent `synced` et la relance ultérieure complète uniquement le reliquat.
  - **Révocation hors transaction et priorité :** Lors d'un retour d'invendus (`BatchService.returnUnsoldTickets`), la transaction Firestore marque atomiquement les tickets en `status: 'disabled'` et `syncStatus: 'pending_disable'`. Hors transaction Firestore, `revokeReturnedTicketsOnRouter` désactive chaque utilisateur sur le routeur (`disableHotspotUser`) et coupe toute session active associée (`activeSessions`). Si le routeur est indisponible, le retour commercial reste acquis en base et la révocation est rejouée en priorité absolue (`pending_disable` avant `pending_create`) dès le retour en ligne du routeur.
  - **Limites de validation :** Exclusivement testé sur le simulateur en mémoire (`InMemoryMikrotikSimulator`) ; aucune connexion réseau réelle vers un routeur MikroTik physique n'a été ouverte.
- **Environnement Firebase Emulator :** L'absence d'environnement Java JRE et de la CLI `firebase-tools` sur la machine hôte Windows est constatée. Conformément aux directives de transparence, aucun résultat d'émulateur n'est simulé ; les transactions et verrous concurrents sont testés via `InMemoryTransactionRunner` avec contrôle strict `reads-before-writes`.
- **API REST v1 actuellement exposée sous `/api/v1` :**
  - **Routeurs MikroTik (`/api/v1/routers`) :**
    - `GET /api/v1/routers` : Liste paginée et filtrée (`status`, `rosVersion`, `zoneId`) des routeurs enregistrés (Super Admin exclusivement, sans aucun secret).
    - `GET /api/v1/routers/:id` : Consultation détaillée d'un routeur (Super Admin exclusivement, DTO assaini via `sanitizeRouterForApi`).
    - `POST /api/v1/routers` : Enregistrement d'un routeur avec verrouillage d'unicité (`router_ip`, `router_name`) et chiffrement immédiat AES-256-GCM des identifiants (Super Admin exclusivement).
    - `PATCH /api/v1/routers/:id` : Mise à jour des métadonnées et rotation optionnelle des identifiants chiffrés (Super Admin exclusivement).
    - `POST /api/v1/routers/:id/test-connection` : Test de connectivité et d'authentification via `IMikrotikClient` avec mise à jour de l'état observé (`online`, `unreachable`, `offline`) et traçabilité d'audit (Super Admin exclusivement).
  - **Supervision Administrative (`/api/v1/admin/dashboard`) :**
    - `GET /api/v1/admin/dashboard/overview` : Vue synthétique globale (lots par statut, tickets générés/disponibles/utilisés/désactivés/retournés sans double comptage, indicateurs financiers consolidés, alertes de litiges et anomalies, comptage performant des tickets en ligne directs).
    - `GET /api/v1/admin/dashboard/financials` : Tableau de bord financier approfondi (encaissements, créances exigibles ventilées par vendeur et triées par montant décroissant, avoirs et remboursements, commissions débloquées/payées/dues).
    - `GET /api/v1/admin/dashboard/batches` : Supervision du parc de lots et audit d'intégrité (détection déterministe de 7 anomalies ; filtrage par statut, vendeur et présence d'anomalies).
    - `GET /api/v1/admin/dashboard/discrepancies` : Supervision centralisée des déclarations d'écarts et litiges (filtrage par statut `pending`/`approved`/`rejected`, par vendeur, par lot, montants associés).
  - **Forfaits (`/api/v1/plans`) :** CRUD complet avec contrôle RBAC et validation Zod.
  - **Points de Vente (`/api/v1/points-of-sale`) :** CRUD complet avec validation relationnelle et isolation vendeur stricte.
  - **Zones Wi-Fi (`/api/v1/wifi-zones`) :** CRUD complet avec isolation multi-tenant.
  - **Vendeurs (`/api/v1/vendors`) :** Gestion des comptes avec verrous d'unicité et cloisonnement strict.
  - **Lots physiques (`/api/v1/batches`) :**
    - `POST /api/v1/batches` : Création avec rattachement obligatoire à un point de vente.
    - `GET /api/v1/batches` : Liste et filtrage cloisonné Super Admin / Vendeurs.
    - `GET /api/v1/batches/:id` : Consultation détaillée avec suivi de progression.
    - `GET /api/v1/batches/:id/tickets` : Consultation paginée des tickets d'un lot (`page`, `limit` max 200, filtre `status`), accessible au Super Admin et au seul vendeur assigné, avec masquage des mots de passe des tickets déjà utilisés/désactivés.
    - `POST /api/v1/batches/:id/assign` : Attribution du lot avec immuabilité de provenance.
    - `POST /api/v1/batches/:id/generate` : Déclenchement de la génération physique des tickets avec verrouillage non-réentrant (`batch_generation`) et provisionnement MikroTik initial si un routeur est rattaché à la zone.
    - `POST /api/v1/batches/:id/sync` : Synchronisation et réconciliation manuelle des tickets en attente (`pending_disable` en priorité, puis `pending_create` et `sync_error`) vers le routeur MikroTik de la zone (Super Admin exclusif).
    - `POST /api/v1/batches/:id/collections` : Enregistrement d'un encaissement physique (Super Admin exclusif, validation Zod, détection de surpaiement, idempotence de rejeu).
    - `POST /api/v1/batches/:id/returns` : Restitution d'invendus avec désactivation physique des tickets (`status: 'disabled'`, `syncStatus: 'pending_disable'`) et révocation immédiate hors transaction sur le routeur MikroTik (`disabled_on_router`).
    - `POST /api/v1/batches/:id/discrepancies` : Déclaration d'écart (Vendeur assigné ou Super Admin, statut initial `pending`, pas d'altération financière immédiate).
    - `POST /api/v1/batches/:id/discrepancies/:discrepancyId/resolve` : Arbitrage d'un écart (Super Admin exclusif, décision `approved` ou `rejected`, recalcul immédiat du solde dû si approuvé).
    - `POST /api/v1/batches/:id/reconcile` : Rapprochement et clôture comptable (Super Admin exclusif, blocage strict si écart `pending`, création transactionnelle de la commission, statut final `closed`).
    - `POST /api/v1/batches/:id/refunds` : Remboursement d'avoir au vendeur (Super Admin exclusif, historique traçable, transition automatique vers `settled` si commission déjà soldée).
  - **Commissions (`/api/v1/commissions`) :**
    - `GET /api/v1/commissions/:id` : Consultation détaillée d'une commission (Super Admin ou vendeur bénéficiaire avec isolation).
    - `POST /api/v1/commissions/:id/payout` : Versement d'acompte ou solde de commission (Super Admin exclusif, idempotence par transactionId, transition à `paid_out` et du lot à `settled`).
- **Firestore distant (`tikwifi-8c838`) :** Aucune écriture non autorisée en production ; validation intégrale sur les dépôts en mémoire.

---

## 19. Prochaine mission autorisée

> [!IMPORTANT]
> **Prochaine étape du projet :**  
> **MISSION 04.6-G — Webhook de connexion MikroTik (on-login / on-logout) et réconciliation périodique des sessions**
>
> *Prérequis obligatoire : Présentation et validation par l'utilisateur du rapport final de la Mission 04.6-F2.*

### Cadre strict des prochaines étapes :
- **Mission 04.6-G :** Exposer l'endpoint sécurisé de notification réseau MikroTik (`on-login` / `on-logout`) et le moteur de réconciliation périodique des sessions actives via `IMikrotikClient`, reliés au socle métier `TicketService` (`recordTicketFirstLogin`, `recordTicketSessionUpdate`, `expireOrExhaustTicket`).
- **Interdictions formelles :**
  - Ne pas connecter de routeur physique MikroTik réel.
  - Ne pas effectuer d'écriture sur Firestore distant.

---

## Règle finale

Ce document est la référence métier principale de TikWiFi. Toute mission doit le consulter avant de commencer, respecter les décisions qu'il contient et signaler les contradictions éventuelles.

**TikWiFi doit devenir un outil opérationnel fiable, sécurisé et utilisable en production, et non une démonstration visuelle.**