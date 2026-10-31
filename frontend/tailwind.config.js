/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef6ff',
          100: '#d9eaff',
          200: '#bbd9fe',
          300: '#8ec0fc',
          400: '#599df8',
          500: '#337bf0',
          600: '#1f5ee3',
          700: '#1849ce',
          800: '#193da7',
          900: '#1a3784',
          950: '#142350',
        },
      },
    },
  },
  plugins: [],
};
