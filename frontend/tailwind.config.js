/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Identité Visuelle Officielle MIKXALINK
        // Obsidienne (#0B0B0E / #16161A), Blanc (#FFFFFF), Gris (#E4E7EC / #F7F8FA), Cuivre Signal (#E86A1C), Or Champagne (#F5B841)
        brand: {
          orange: {
            DEFAULT: '#E86A1C',
            hover: '#CC5711',
            deep: '#A84409',
            light: '#FF8B42',
            soft: '#FFF4EC',
            muted: '#FFE2CE',
            border: '#F6C8A8',
          },
          yellow: {
            DEFAULT: '#F5B841',
            hover: '#E2A328',
            soft: '#FFF9EA',
            muted: '#FEF0C7',
            border: '#F9DC96',
            ink: '#7A5200',
          },
          black: {
            DEFAULT: '#0B0B0E',
            deep: '#070709',
            elevated: '#16161A',
            soft: '#27272E',
          },
          // Aliases conservés pour rétrocompatibilité propre
          navy: {
            DEFAULT: '#16161A',
            deep: '#0B0B0E',
            elevated: '#222228',
            soft: '#3F3F46',
          },
          cobalt: {
            DEFAULT: '#E86A1C',
            hover: '#CC5711',
            deep: '#A84409',
            light: '#FF8B42',
            soft: '#FFF4EC',
            muted: '#FFE2CE',
            border: '#F6C8A8',
          },
          cyan: {
            DEFAULT: '#F5B841',
            hover: '#E2A328',
            soft: '#FFF9EA',
            border: '#F9DC96',
          },
        },
        surface: {
          canvas: '#F1F2F4',
          secondary: '#E8EAED',
          card: '#FFFFFF',
          inner: '#F5F6F8',
          subtle: '#F7F8FA',
          muted: '#ECEEF2',
          border: '#E8EAED',
          'border-strong': '#D5D9E0',
        },
        ink: {
          primary: '#171717',
          secondary: '#6B7280',
          muted: '#9CA3AF',
        },
        // Tokens historiques alignés sur la nouvelle identité officielle
        tikwifi: {
          orange: '#F07824',
          yellow: {
            DEFAULT: '#FFC247',
            light: '#FFF9E8',
            hover: '#F5B027',
            dark: '#8A5B00',
          },
          black: '#171717',
          gray: {
            bg: '#F1F2F4',
            border: '#E8EAED',
            text: '#6B7280',
            subtle: '#F5F6F8',
          },
        },
      },
      fontFamily: {
        brand: ['Fraunces', 'Georgia', '"Times New Roman"', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['Outfit', '"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        'xl': '0.875rem',
        '2xl': '1.25rem',
        '3xl': '1.5rem',
      },
      boxShadow: {
        '2xs': '0 1px 2px rgba(23, 23, 23, 0.03)',
        'xs': '0 1px 3px rgba(23, 23, 23, 0.05)',
        'card': '0 1px 2px rgba(23, 23, 23, 0.03), 0 4px 14px -8px rgba(23, 23, 23, 0.06)',
        'card-hover': '0 4px 12px -4px rgba(23, 23, 23, 0.08), 0 10px 24px -12px rgba(23, 23, 23, 0.08)',
        'bento': '0 1px 2px rgba(23, 23, 23, 0.03)',
        'orange': '0 10px 24px -10px rgba(240, 120, 36, 0.45)',
        'cobalt': '0 10px 24px -10px rgba(240, 120, 36, 0.45)',
        'navy': '0 10px 24px -10px rgba(23, 23, 23, 0.28)',
        'black': '0 10px 24px -10px rgba(23, 23, 23, 0.28)',
        'floating': '0 8px 24px -6px rgba(23, 23, 23, 0.14)',
        'modal': '0 24px 48px -12px rgba(23, 23, 23, 0.20)',
      },
    },
  },
  plugins: [],
};
