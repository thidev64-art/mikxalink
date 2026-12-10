# MOTION DESIGN — THE CENTRAL SYSTEM (MIKXALINK)

Production cinématique 3D **1920 × 1080 (16:9) — 15 secondes — 30 FPS — Boucle continue parfaite**.

**Concept central :** *Plusieurs fonctions. Un seul système central.*

---

## 1. Inventaire des livrables

### Vidéos & Poster (`video/`)
- `the-central-system-1080p.mp4` — **Livrable principal** : `1920 × 1080`, `16:9`, `15.0s`, `30 FPS`, H.264 High (`yuv420p`, `+faststart`), sans audio.
- `the-central-system-1080p.webm` — **Version web optimisée** : `1920 × 1080`, `30 FPS`, VP9, sans audio.
- `the-central-system-720p-mobile.mp4` — **Version mobile allégée** : `1280 × 720`, `30 FPS`, H.264 Main (`+faststart`), sans audio.
- `the-central-system-poster.webp` & `poster-1080p.png` — Image d'aperçu haute définition identique à l'image `00:00` pour une transition imperceptible au démarrage.

### Images de référence & Storyboard (`references/`)
- `folder-reference-hero.png` — Plan de référence studio du dossier 3D en verre fumé noir translucide (logo MIKXALINK gravé en façade, documents visibles par réfraction optique).
- `documents-5-reference-sheet.png` — Planche de référence des 5 documents en verre blanc dépoli (`01 ROUTERS`, `02 NETWORK`, `03 VPN`, `04 PAYMENTS`, `05 TICKETS`).
- `storyboard-5-scenes.png` — Planche contact des 5 scènes clés + plan héros.
- `scene-01-reveal.png` (`00:00`), `scene-02-opening.png` (`00:03.35`), `scene-03-expansion.png` (`00:06.90`), `scene-04-connection.png` (`00:10.10`), `scene-05-convergence.png` (`00:13.60`).

### Projet source 3D (`source/`)
- `the-central-system.html` — Scène Three.js autonome (supporte l'aperçu temps réel via `?play=1` et le rendu déterministe image par image via `window.__CENTRAL_SYSTEM__.renderAt(seconds)`).
- `scene.mjs` — Moteur 3D PBR complet : environnement studio HDRI (`PMREMGenerator`), verre fumé optique à transmission (`ior 1.48`), 5 documents vectoriels `1024×1340`, charnière physique, fibres optiques GLSL HDR à impulsions convergentes et boucle mathématique stricte (`t = 0.0 === t = 15.0`).

---

## 2. Storyboard & Timeline (15,0 secondes)

| Scène | Timecode | Action visuelle |
| :--- | :--- | :--- |
| **01 — REVEAL** | `00:00 → 00:02` | Le dossier en verre fumé noir flotte dans le studio graphite ; approche lente caméra, reflet softbox sur les chanfreins, logo MIKXALINK gravé et feuillets dépolis devinés par réfraction interne. |
| **02 — OPENING** | `00:02 → 00:04` | La façade en verre fumé s'ouvre physiquement sur sa charnière inférieure ; une douce lueur ambre s'éveille à l'intérieur et les 5 documents s'élèvent en éventail décalé. |
| **03 — EXPANSION** | `00:04 → 00:08` | Les 5 documents (`ROUTERS`, `NETWORK`, `VPN`, `PAYMENTS`, `TICKETS`) sortent et se déploient en orbite 3D à différentes profondeurs Z autour du dossier central, en restant parfaitement lisibles. |
| **04 — CONNECTION** | `00:08 → 00:12` | Cinq fines fibres optiques lumineuses relient chaque document à l'ouverture du dossier. Des impulsions blanc/ambre convergent vers le cœur central et font respirer la lueur interne du verre fumé. |
| **05 — CONVERGENCE** | `00:12 → 00:15` | Les fibres s'effacent doucement, les 5 documents réintègrent sans superposition l'intérieur du dossier, la façade se referme et la caméra retrouve exactement la pose `00:00` pour une boucle infinie sans coupure. |

---

## 3. Intégration Landing Page

Les fichiers web prêts à l'emploi sont déployés dans `frontend/public/media/` et déclarés dans `frontend/src/config/landingConfig.ts` :
- `autoplay`, `muted`, `loop`, `playsInline`, `preload="metadata"`, **aucun contrôle vidéo visible**.
- Poster instantané WebP (`platform-showcase-poster.webp`) aligné à l'image 0.
- Version 720p légère servie sur mobile (`<= 767px`), WebM VP9 / MP4 H.264 1080p sur desktop.
- Mise en pause automatique hors viewport (`IntersectionObserver`) et prise en charge de `prefers-reduced-motion`.

---

## 4. Guide de conception sonore (versions publicitaires optionnelles)

La version landing page est strictement **muette** (`-an`). Pour les déclinaisons publicitaires / réseaux sociaux, utiliser le découpage de cues suivant :

- `00:00–15:00` : Nappe électronique atmosphérique minimaliste en Do mineur, filtre passe-bas doux.
- `00:00.2` : Souffle grave subtil à l'approche du dossier.
- `00:02.1` : Clic mécanique feutré + glissement de verre à l'ouverture de la charnière.
- `00:04.0–00:07.2` : 5 harmoniques cristallines discrètes, espacées à l'émergence de chaque document.
- `00:08.1–00:11.8` : Pulsations numériques soyeuses synchronisées sur l'arrivée des impulsions optiques dans le dossier.
- `00:13.8–00:14.8` : Fermeture feutrée sourde et résolution harmonique propre.
