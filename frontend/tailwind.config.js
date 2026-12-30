/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        navy: {
          950: '#070b14',
          900: '#0f172a',
          800: '#162033',
          700: '#1e293b',
        },
      },
      boxShadow: {
        card: '0 8px 30px rgba(0, 0, 0, 0.24)',
        'card-light': '0 4px 20px rgba(15, 23, 42, 0.06)',
      },
    },
  },
  plugins: [],
};
