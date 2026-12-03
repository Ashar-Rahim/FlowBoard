import animate from 'tailwindcss-animate';
import defaultTheme from 'tailwindcss/defaultTheme';
import type { Config } from 'tailwindcss';

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const brandSteps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
const brand = Object.fromEntries(brandSteps.map((s) => [s, token(`brand-${s}`)]));

const labelNames = [
  'green', 'yellow', 'orange', 'red', 'purple', 'blue', 'sky', 'lime', 'pink', 'gray',
] as const;
const label = Object.fromEntries(
  labelNames.map((n) => [
    n,
    { DEFAULT: token(`label-${n}-solid`), bg: token(`label-${n}-bg`), fg: token(`label-${n}-fg`) },
  ]),
);

const semantic = (name: string, extra: Record<string, string> = {}) => ({
  DEFAULT: token(name),
  text: token(`${name}-text`),
  subtle: token(`${name}-subtle`),
  ...extra,
});

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1.5rem' },
    extend: {
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', ...defaultTheme.fontFamily.sans],
      },
      fontSize: {
        '2xs': ['11px', { lineHeight: '16px' }],
        xs: ['12px', { lineHeight: '16px' }],
        sm: ['13px', { lineHeight: '20px' }],
        base: ['14px', { lineHeight: '20px' }],
        lg: ['16px', { lineHeight: '24px' }],
        xl: ['18px', { lineHeight: '28px' }],
        '2xl': ['22px', { lineHeight: '30px', letterSpacing: '-0.01em' }],
        '3xl': ['28px', { lineHeight: '36px', letterSpacing: '-0.02em' }],
      },
      colors: {
        background: token('background'),
        surface: {
          DEFAULT: token('surface'),
          raised: token('surface-raised'),
          sunken: token('surface-sunken'),
        },
        subtle: { DEFAULT: token('subtle'), strong: token('subtle-strong') },
        overlay: token('overlay'),
        'on-brand': token('text-on-brand'),
        border: { DEFAULT: token('border'), strong: token('border-strong') },
        input: token('input'),
        ring: token('ring'),
        brand: { ...brand, DEFAULT: token('brand-600'), text: token('brand-text') },
        success: semantic('success'),
        warning: semantic('warning'),
        danger: semantic('danger', { hover: token('danger-hover') }),
        info: semantic('info'),
        label,
      },
      textColor: {
        primary: token('text-primary'),
        secondary: token('text-secondary'),
        muted: token('text-muted'),
      },
      borderRadius: {
        sm: '6px',
        md: '8px',
        lg: '12px',
        xl: '16px',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
      },
      zIndex: {
        raised: '10',
        sticky: '20',
        header: '30',
        overlay: '40',
        modal: '50',
        popover: '60',
        toast: '70',
        tooltip: '80',
      },
      opacity: {
        overlay: 'var(--overlay-opacity)',
      },
      transitionDuration: {
        fast: '120ms',
        DEFAULT: '160ms',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
      },
      animation: {
        shimmer: 'shimmer 1.6s ease-in-out infinite',
      },
    },
  },
  plugins: [animate],
} satisfies Config;
