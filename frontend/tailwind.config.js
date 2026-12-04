/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Charte Graphique Officielle TikWiFi
        tikwifi: {
          yellow: {
            DEFAULT: '#FBBF24', // Jaune principal officiel
            light: '#FEF3C7',   // Fond doux jaune
            hover: '#F59E0B',   // Jaune soutenu au survol
            dark: '#D97706',
          },
          black: '#171717',    // Noir profond officiel
          gray: {
            bg: '#F5F5F5',     // Fond secondaire neutre
            border: '#E5E5E5', // Bordures discrètes
            text: '#737373',   // Texte secondaire
            subtle: '#FAFAFA', // Blanc cassé / carte
          },
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        '2xl': '1rem',
        '3xl': '1.5rem',
      },
      boxShadow: {
        'card': '0 1px 3px 0 rgba(0, 0, 0, 0.04), 0 1px 2px -1px rgba(0, 0, 0, 0.04)',
        'card-hover': '0 4px 6px -1px rgba(0, 0, 0, 0.07), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
        'modal': '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
      },
    },
  },
  plugins: [],
};
