const darkTheme = require('./tailwind.dark.cjs')

const config = {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // `md` and `tab` are the tablet breakpoint at 640px (not 768) so portrait tablets such as the 752px HONOR Pad get the
      // tablet shell, tables and 2-column forms instead of the phone layout.
      screens: { md: '640px', tab: '640px' },
      fontFamily: {
        // Arabic glyphs fall through to Noto Sans Arabic (bilingual names, RTL screens).
        sans: ['Inter', '"Noto Sans Arabic"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
      },
      fontSize: {
        // Mirrors --h*-size in src/styles/tokens.css.
        // text-xs is pinned to 12px: the 14px desktop root would make it 10.5px, below the smallest permitted size (UX-S06).
        // Clarity (Dec 2026): nothing below 13px; large titles and card values follow docs CLARITY-SPEC.
        'xs': ['13px', { lineHeight: '1.125rem' }],
        'display': ['34px', { lineHeight: '1.2', letterSpacing: '-0.025em' }],
        'h1': ['28px', { lineHeight: '1.2', letterSpacing: '-0.022em' }],
        'h2': ['20px', { lineHeight: '1.25', letterSpacing: '-0.015em' }],
        'h3': ['17px', { lineHeight: '1.4', letterSpacing: '-0.012em' }],
        'body': ['15px', { lineHeight: '1.5' }],
        'caption': ['13px', { lineHeight: '1.4' }],
        'micro': ['13px', { lineHeight: '1.3' }], // smallest permitted size (--micro-size)
      },
      zIndex: {
        // Mirrors --z-* in tokens.css.
        'sticky': '20',
        'nav': '30',
        'dropdown': '40',
        'modal': '50',
        'sheet': '60',
        'toast': '80',
        'tooltip': '90',
      },
      spacing: {
        'grid-1': '8px',
        'grid-2': '16px',
        'grid-3': '24px',
        'grid-4': '32px',
        'grid-6': '48px',
      },
      // The root font is 14px, so rem-based sizes are 12.5% smaller than their name suggests
      // (h-11 = 38.5px, not 44px). `h-touch` / `min-h-touch` / `w-touch` are the real 44px
      // touch target and must be used anywhere a finger has to hit it.
      height: { touch: '44px' },
      width: { touch: '44px' },
      minHeight: { touch: '44px' },
      minWidth: { touch: '44px' },
      maxWidth: {
        'content': '1880px', // --content-max
      },
      colors: {
        // Clarity: Apple system blue as the one action colour.
        primary: {
          50: '#EEF5FF',
          100: '#DCEBFD',
          200: '#B9D6FB',
          300: '#86B8F6',
          400: '#4B98EF',
          500: '#1A82EA',
          600: '#0066CC', // was #0071E3: 4.2:1 on grey fills; this passes AA (5:1) on white and grey
          700: '#0062C4',
          800: '#00539F',
          900: '#003F7A',
          950: '#002A52',
        },
        surface: {
          DEFAULT: '#F5F5F7',
          card: '#FFFFFF',
          border: '#E5E5EA',
        },
        text: {
          primary: '#1D1D1F',
          secondary: '#636366',
        },
        accent: '#34C759',
        // Apple greys. 500 and darker pass AA for text on white; 400 is for icons and chevrons only.
        neutral: {
          50: '#F5F5F7',
          100: '#EDEDF0',
          200: '#E3E3E8',
          300: '#D1D1D6',
          400: '#AEAEB2',
          500: '#6E6E73',
          600: '#636366',
          700: '#48484A',
          800: '#2C2C2E',
          900: '#1D1D1F',
        },
        slate: {
          50: '#F5F5F7',
          100: '#EDEDF0',
          200: '#E3E3E8',
          300: '#D1D1D6',
          400: '#AEAEB2',
          500: '#6E6E73',
          600: '#636366',
          700: '#48484A',
          800: '#2C2C2E',
          900: '#1D1D1F',
        },
        ink: { DEFAULT: '#1D1D1F', 2: '#424245', 3: '#636366', 4: '#8E8E93' },
        tile: {
          blue: '#0A84FF', green: '#34C759', indigo: '#5856D6', orange: '#FF9500', teal: '#30B0C7',
          purple: '#AF52DE', mint: '#00C7BE', pink: '#FF2D55', red: '#FF3B30', gray: '#8E8E93', yellow: '#FFCC00',
        },
        // Status: DEFAULT is the solid colour; fg/bg/border are the tinted trio
        // (mirrors --{status}-fg/-bg/-border). Always pair colour with text or an icon.
        success: { DEFAULT: '#1E7D36', fg: '#1E7D36', bg: 'rgba(52,199,89,0.14)', border: 'rgba(52,199,89,0.28)' }, // Dec 26 (owner): green carries meaning again (paid, received, settled)
        warning: { DEFAULT: '#FF9500', fg: '#B25000', bg: 'rgba(255,149,0,0.14)', border: 'rgba(255,149,0,0.30)' },
        error: { DEFAULT: '#FF3B30', fg: '#C4161C', bg: 'rgba(255,59,48,0.12)', border: 'rgba(255,59,48,0.28)' },
        info: { DEFAULT: '#0A84FF', fg: '#0066CC', bg: 'rgba(10,132,255,0.12)', border: 'rgba(10,132,255,0.28)' },
        tenant: 'var(--tenant-brand)',
      },
      borderRadius: {
        // Clarity: softer, Apple-like corners. Cards use rounded-2xl (20px) via Card; controls 10-14px.
        'sm': '6px',
        DEFAULT: '6px',
        'md': '10px',
        'lg': '14px',
        'xl': '16px',
        '2xl': '20px',
        '3xl': '24px',
      },
      transitionDuration: {
        'fast': '100ms',
        'ui': '150ms',
        'panel': '200ms',
      },
      transitionTimingFunction: {
        'standard': 'cubic-bezier(0.2, 0, 0, 1)',
      },
      keyframes: {
        slideUp: {
          '0%': { transform: 'translateY(4px)', opacity: 0 },
          '100%': { transform: 'translateY(0)', opacity: 1 },
        },
        pulse: {
          '50%': { opacity: 0.5 },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '10%, 30%, 50%, 70%, 90%': { transform: 'translateX(-4px)' },
          '20%, 40%, 60%, 80%': { transform: 'translateX(4px)' },
        },
      },
      animation: {
        slideUp: 'slideUp 200ms ease-out',
        shake: 'shake 300ms ease-in-out',
      },
      boxShadow: {
        'sm': '0 0 0 0.5px rgb(0 0 0 / 0.04), 0 1px 2px rgb(0 0 0 / 0.04)',
        'md': '0 0 0 0.5px rgb(0 0 0 / 0.05), 0 4px 14px -4px rgb(0 0 0 / 0.10)',
        'lg': '0 0 0 0.5px rgb(0 0 0 / 0.05), 0 18px 40px -12px rgb(0 0 0 / 0.18)',
        'card': '0 0 0 0.5px rgb(0 0 0 / 0.05), 0 1px 3px rgb(0 0 0 / 0.04), 0 12px 32px -14px rgb(0 0 0 / 0.10)',
        'tile': '0 1px 2px rgb(0 0 0 / 0.12)',
      },
    },
  },
  plugins: [],
}

const dark = darkTheme(config.theme.extend.colors)
Object.assign(config.theme.extend, dark.extend)
config.plugins.push(dark.plugin)

module.exports = config
