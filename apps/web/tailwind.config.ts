import type { Config } from 'tailwindcss'
import animate from 'tailwindcss-animate'
import plugin from 'tailwindcss/plugin'

// Every color here points at a token in src/styles/tokens.css.
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`

export default {
  // `dark:` applies inside `.dark` but not inside a `.light` subtree (the gallery's light panel).
  darkMode: ['variant', '&:is(.dark *):not(.light *)'],
  content: ['./src/**/*.{ts,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        background: token('background'),
        foreground: token('foreground'),
        pitch: {
          DEFAULT: token('pitch'),
          foreground: token('pitch-foreground'),
          muted: token('pitch-muted'),
          ink: token('pitch-ink'),
        },
        line: token('line'),
        stadium: {
          DEFAULT: token('stadium'),
          foreground: token('stadium-foreground'),
          muted: token('stadium-muted'),
          raised: token('stadium-raised'),
          border: token('stadium-border'),
        },
        sport: {
          football: token('sport-football'),
          futsal: token('sport-futsal'),
          volleyball: token('sport-volleyball'),
          basketball: token('sport-basketball'),
          badminton: token('sport-badminton'),
          pickleball: token('sport-pickleball'),
          tennis: token('sport-tennis'),
          'table-tennis': token('sport-table-tennis'),
          other: token('sport-other'),
        },
        surface: {
          DEFAULT: token('surface'),
          raised: token('surface-raised'),
          strong: token('surface-strong'),
        },
        main: { DEFAULT: token('main'), foreground: token('main-foreground') },
        support: { DEFAULT: token('support'), foreground: token('support-foreground') },
        attention: { DEFAULT: token('attention'), foreground: token('attention-foreground') },
        urgent: token('urgent'),
        past: { DEFAULT: token('past'), foreground: token('past-foreground') },
        stat: token('stat'),
        faint: token('faint'),
        board: {
          DEFAULT: token('board'),
          foreground: token('board-foreground'),
          muted: token('board-muted'),
        },
        action: {
          DEFAULT: token('action'),
          foreground: token('action-foreground'),
          ink: token('action-ink'),
        },
        danger: { DEFAULT: token('danger'), foreground: token('danger-foreground') },
        success: { DEFAULT: token('success'), foreground: token('success-foreground') },
        warning: token('warning'),
        info: token('info'),
        card: { DEFAULT: token('card'), foreground: token('card-foreground') },
        popover: { DEFAULT: token('popover'), foreground: token('popover-foreground') },
        primary: { DEFAULT: token('primary'), foreground: token('primary-foreground') },
        secondary: { DEFAULT: token('secondary'), foreground: token('secondary-foreground') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        accent: { DEFAULT: token('accent'), foreground: token('accent-foreground') },
        destructive: {
          DEFAULT: token('destructive'),
          foreground: token('destructive-foreground'),
        },
        border: token('border'),
        input: token('input'),
        ring: token('ring'),
        chart: {
          '1': token('chart-1'),
          '2': token('chart-2'),
          '3': token('chart-3'),
          '4': token('chart-4'),
          '5': token('chart-5'),
        },
      },
      fontFamily: {
        sans: ['var(--font-body)', 'system-ui', 'sans-serif'],
        // Nunito, extra bold: headings, times and big numerals.
        heading: ['var(--font-num)', 'var(--font-body)', 'sans-serif'],
        // The common style's display face (ADR 0081): Saira, black and leaning.
        display: ['var(--font-display)', 'var(--font-body)', 'sans-serif'],
        // Facts: labels, values, counts, table cells. Never slanted.
        info: ['var(--font-info)', 'var(--font-body)', 'sans-serif'],
      },
      // One switch (--radius, tokens.css): 18px in the app; the landing page still sets its own.
      borderRadius: {
        DEFAULT: 'calc(var(--radius) * 0.5)',
        sm: 'calc(var(--radius) * 0.333)',
        md: 'calc(var(--radius) * 0.667)',
        lg: 'var(--radius)',
        xl: 'calc(var(--radius) * 1.222)',
        '2xl': 'calc(var(--radius) * 1.556)',
        '3xl': 'calc(var(--radius) * 2)',
        panel: 'var(--radius-panel)',
        card: 'var(--radius-card)',
      },
      boxShadow: {
        glow: '0 0 24px hsl(var(--glow) / 0.35)',
        float: '0 24px 48px hsl(var(--shadow) / 0.18)',
        offset: '4px 4px 0 hsl(var(--shadow) / 0.12)',
        card: '0 14px 32px -10px hsl(var(--shadow) / 0.45), 0 2px 6px hsl(var(--shadow) / 0.2)',
      },
      dropShadow: {
        glow: '0 0 24px hsl(var(--glow) / 0.35)',
      },
      transitionTimingFunction: {
        out: 'var(--ease-out)',
      },
      transitionDuration: {
        fast: 'var(--duration-fast)',
        base: 'var(--duration-base)',
        slow: 'var(--duration-slow)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [
    animate,
    // The match card sizes itself by its own width (its .mc-wrap is the query container):
    // compact on a phone and in a narrow column, full on a wide card.
    plugin(({ addVariant }) => {
      addVariant('card-narrow', '@container (width < 27rem)')
      addVariant('card-wide', '@container (width >= 27rem)')
    }),
  ],
} satisfies Config
