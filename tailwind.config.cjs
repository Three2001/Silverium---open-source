/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx,js,jsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#060810',
          900: '#090b14',
          850: '#0c0f1c',
          800: '#0f1324',
          750: '#13182c',
          700: '#192038',
          600: '#242e4d',
        },
        gold: {
          200: '#f5e1b5',
          300: '#edd196',
          400: '#e5c17b',
          500: '#c89b4b',
          600: '#a37b35',
          700: '#7a5a24',
        },
        moonlight: {
          100: '#f1f5ff',
          200: '#dfe6f6',
          300: '#b8c4e0',
          400: '#8f9bbd',
          500: '#647091',
          600: '#46506e',
        },
        crimson: {
          400: '#ef6b7a',
          500: '#e05263',
          600: '#be3b4b',
        },
        emerald: {
          400: '#4ade80',
          500: '#22c55e',
        },
      },
      fontFamily: {
        display: [
          'Cinzel',
          '"Noto Serif SC"',
          '"Source Han Serif SC"',
          '"Songti SC"',
          '"Microsoft YaHei UI"',
          'Georgia',
          'Times New Roman',
          'serif',
        ],
        sans: [
          '"Plus Jakarta Sans"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          '"PingFang SC"',
          '"Noto Sans SC"',
          '"Segoe UI"',
          'system-ui',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', 'Consolas', '"Microsoft YaHei UI"', 'monospace'],
      },
      boxShadow: {
        glass: '0 12px 40px -12px rgba(0, 0, 0, 0.72), inset 0 1px 0 0 rgba(229, 193, 123, 0.08)',
        gold: '0 0 24px -6px rgba(229, 193, 123, 0.32)',
        'gold-sm': '0 0 12px -3px rgba(229, 193, 123, 0.25)',
      },
      backgroundImage: {
        'victorian-radial':
          'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(200, 155, 75, 0.10), transparent 65%), radial-gradient(ellipse 60% 45% at 100% 100%, rgba(56, 78, 140, 0.14), transparent 70%)',
      },
      opacity: {
        4: '0.04',
        6: '0.06',
        8: '0.08',
        12: '0.12',
        14: '0.14',
        16: '0.16',
        18: '0.18',
        22: '0.22',
        24: '0.24',
        28: '0.28',
        32: '0.32',
        38: '0.38',
      },
    },
  },
  plugins: [],
};
