/**
 * Configuration centralisée de la landing page.
 *
 * 1. Identité de marque (LANDING_BRAND) :
 *    Point unique pour mettre à jour le nom ou le logo sur toute la landing page
 *    sans modifier la structure des sections.
 *
 * 2. Zone Motion Design (MOTION_SHOWCASE_CONFIG) :
 *    Intègre la séquence cinématique 3D "THE CENTRAL SYSTEM" (15s, 16:9, boucle muette).
 *    Pour remplacer la vidéo ultérieurement, il suffit de mettre à jour les chemins ci-dessous.
 */

export interface LandingBrandConfig {
  name: string;
  tagline: string;
  shortDescriptor: string;
}

export const LANDING_BRAND: LandingBrandConfig = {
  name: 'MIKXALINK',
  tagline: "Automatisation & commercialisation d'accès Wi-Fi",
  shortDescriptor: 'Plateforme Hotspot MikroTik',
};

export interface MotionShowcaseConfig {
  /** Vidéo principale Desktop 1080p H.264 sans audio. */
  videoMp4Src: string | null;
  /** Vidéo web optimisée Desktop 1080p VP9 sans audio. */
  videoWebmSrc: string | null;
  /** Version mobile allégée 720p H.264 sans audio. */
  videoMobileMp4Src: string | null;
  /** Poster haute définition aligné sur la première image pour un chargement instantané. */
  posterSrc: string | null;
  /** Ratio du conteneur vidéo (16:9). */
  aspectRatio: '16/9';
  /** Libellé accessible décrivant la séquence produit. */
  ariaLabel: string;
  /** Titre discret de repli si aucune source vidéo n'est configurée. */
  placeholderTitle: string;
  /** Sous-titre de repli si aucune source vidéo n'est configurée. */
  placeholderSubtitle: string;
  /** Chemin cible recommandé. */
  targetAssetPath: string;
}

export const MOTION_SHOWCASE_CONFIG: MotionShowcaseConfig = {
  videoMp4Src: '/media/platform-showcase.mp4',
  videoWebmSrc: '/media/platform-showcase.webm',
  videoMobileMp4Src: '/media/platform-showcase-mobile.mp4',
  posterSrc: '/media/platform-showcase-poster.webp',
  aspectRatio: '16/9',
  ariaLabel:
    'THE CENTRAL SYSTEM — Dossier central en verre fumé unifiant Routeurs, Réseau, VPN, Paiements Mobile Money et Tickets Wi-Fi',
  placeholderTitle: 'Démonstration produit — Motion Design',
  placeholderSubtitle:
    'Plusieurs fonctions techniques et commerciales réunies dans un seul système central.',
  targetAssetPath: '/media/platform-showcase.mp4',
};
