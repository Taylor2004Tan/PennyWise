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
        obsidian: {
          950: '#060a09',
          900: '#0a1210',
          850: '#0d1714',
          800: '#111e1a',
          700: '#182b24',
        },
        // Remap navy tokens to obsidian-emerald so every existing surface stays cohesive
        navy: {
          950: '#060a09',
          900: '#0a1210',
          800: '#111e1a',
          700: '#182b24',
        },
        mint: {
          300: '#a7f3d0',
          400: '#5cf2a0',
          500: '#34d399',
          600: '#10b981',
        },
        sage: {
          50: '#eef4f1',
          100: '#e2ece7',
          400: '#8fa399',
          500: '#647d72',
        },
      },
      boxShadow: {
        card: '0 14px 40px -12px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(215, 255, 234, 0.10)',
        'card-light': '0 10px 30px -12px rgba(6, 40, 27, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
        'mint-glow': '0 0 24px rgba(92, 242, 160, 0.28), 0 8px 24px rgba(16, 185, 129, 0.22)',
        'mint-sm': '0 0 14px rgba(92, 242, 160, 0.22)',
      },
    },
  },
  plugins: [],
};
