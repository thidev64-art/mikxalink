# TikWiFi — Frontend Web Application

Application web frontend pour la plateforme **TikWiFi** (Gestion commerciale et technique de points de vente Wi-Fi Hotspot MikroTik).

## Stack Technique

- **Framework :** React 19 (TypeScript)
- **Bundler / Outillage :** Vite 8
- **Styling :** Tailwind CSS v3 & Lucide React
- **Routage :** React Router DOM v7
- **Authentification & RBAC :** Clerk React (`@clerk/clerk-react`)
- **Appels API :** Client centralisé typé (`apiClient`) avec gestion des erreurs 401/403/500 et injection du token Bearer

## Architecture Modulaire (`src/`)

```
frontend/src/
├── app/                  # Configuration racine, routage et gardes de routes
│   ├── App.tsx           # Composant racine avec ClerkProvider conditionnel
│   ├── ProtectedRoute.tsx# Garde de route avec contrôle de rôles RBAC (Super Admin, Vendor)
│   └── routes.tsx        # Déclaration de l'ensemble des routes (Admin, Vendor, Public)
├── components/           # Composants partagés
│   ├── common/           # Composants structurels (Navbar, Sidebar, ClerkMissingBanner)
│   └── ui/               # Composants d'interface (Button, Card, Badge, Spinner)
├── hooks/                # Hooks React personnalisés
│   ├── useAuthUser.ts    # Récupération de l'utilisateur Clerk et rôle applicatif
│   └── useApiHealth.ts   # Monitoring en temps réel de la connectivité API (/health)
├── layouts/              # Gabarits de pages
│   ├── AdminLayout.tsx   # Layout responsive Super Admin (Sidebar + Topbar + Content)
│   ├── VendorLayout.tsx  # Layout préparé pour l'espace Vendeur
│   └── AuthLayout.tsx    # Layout centré pour la connexion
├── lib/                  # Utilitaires transversaux (cn, formatteurs FCFA/dates/durées)
├── pages/                # Vues applicatives
│   ├── admin/            # Pages Super Admin (Overview + Placeholders connectés aux routes API)
│   ├── auth/             # Page de connexion (LoginPage avec Clerk SignIn)
│   └── common/           # Pages d'erreur (UnauthorizedPage 403, NotFoundPage 404)
├── services/             # Clients de communication backend
│   ├── apiClient.ts      # Fetch client centralisé avec gestion des tokens et erreurs
│   └── healthService.ts  # Appel vers GET /api/v1/health
└── types/                # Définitions TypeScript
    ├── api.ts            # Formats de réponses API, erreurs, pagination
    ├── auth.ts           # Rôles utilisateur, contexte d'authentification
    └── entities.ts       # Modèles miroirs des entités Firestore du backend
```

## Démarrage Local

### 1. Variables d'environnement
Copiez `.env.example` vers `.env` et ajustez les paramètres :
```bash
cp .env.example .env
```

Variables requises :
- `VITE_API_URL` : URL de l'API backend REST (ex: `http://localhost:5000/api/v1`).
- `VITE_CLERK_PUBLISHABLE_KEY` : Clé publique Clerk du projet (ex: `pk_test_...`).

### 2. Commandes de développement
Depuis la racine du projet ou depuis le dossier `frontend` :

```bash
# Démarrer le serveur de développement Vite (port 3000)
npm run dev:frontend

# Vérifier les types TypeScript
npm run typecheck:frontend

# Compiler pour la production
npm run build:frontend
```

## Intégration Sécurisée Clerk & API

- **Mode Configuré :** Lorsque `VITE_CLERK_PUBLISHABLE_KEY` est renseignée, l'application injecte automatiquement le composant `<SignIn />` officiel de Clerk et transmet le jeton de session dans l'en-tête `Authorization: Bearer <token>` à chaque appel API.
- **Mode Démonstration / Sans clé :** Si la variable Clerk est absente, l'application démarre en mode dégradé avec un bandeau d'information explicite, sans jamais simuler de fausse connexion ni contourner les règles de sécurité RBAC du backend.
