/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        lab: {
          bg: '#f4f7fa',
          surface: '#ffffff',
          border: '#e2e8f0',
          primary: '#0f766e',
          primaryHover: '#0d9488',
          navy: '#0f172a',
        },
      },
    },
  },
  plugins: [],
};
