/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#060E1A',
          900: '#0B192C',
          800: '#0F2537',
          700: '#173650',
        },
        gold: {
          300: '#F8E39B',
          400: '#F3D06B',
          500: '#D4AF37',
          600: '#B58F22',
          700: '#8C6B14',
        },
      },
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
        display: ['Cinzel', 'serif'],
      },
    },
  },
  plugins: [],
};
