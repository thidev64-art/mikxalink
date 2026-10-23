# TikWiFi — Document de référence du projet

**Version :** 1.0 — Fondations du projet  
**Statut :** En préparation du développement  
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

Un lot est destiné à un point de vente sélectionné lors de sa création ou de son attribution.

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

## 7. Commissions et comptabilité

Le Super Admin doit pouvoir modifier les règles de commission depuis les paramètres autorisés.

Exemple de travail, non définitif : une commission de 2 000 FCFA pour un lot de référence de 100 tickets vendus à 100 FCFA chacun.

Cet exemple ne constitue pas un barème permanent et ne signifie pas que la commission est mensuelle ou nécessairement calculée ticket par ticket.

La règle exacte d'acquisition de la commission — attribution du lot, vente constatée ou autre événement — reste à définir avant son implémentation définitive.

Chaque règle doit préciser son mode de calcul et son événement déclencheur.

Une modification de barème ne doit pas changer rétroactivement les commissions déjà acquises.

La plateforme doit distinguer les ventes, les paiements, les frais de transaction, les commissions, les remboursements, les dettes éventuelles et les fonds réellement reçus.

Les soldes affichés doivent être calculés à partir d'opérations financières historisées, et non de modifications arbitraires d'un simple champ de solde.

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

## Règle finale

Ce document est la référence métier principale de TikWiFi. Toute mission doit le consulter avant de commencer, respecter les décisions qu'il contient et signaler les contradictions éventuelles.

**TikWiFi doit devenir un outil opérationnel fiable, sécurisé et utilisable en production, et non une démonstration visuelle.**