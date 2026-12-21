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
        family: {
          foreground: token('family-foreground'),
          field: token('family-field'),
          'field-deep': token('family-field-deep'),
          court: token('family-court'),
          'court-deep': token('family-court-deep'),
          hoop: token('family-hoop'),
          'hoop-deep': token('family-hoop-deep'),
          other: token('family-other'),
          'other-deep': token('family-other-deep'),
        },
        sport: {
          football: { DEFAULT: token('sport-football'), deep: token('sport-football-deep') },
          futsal: { DEFAULT: token('sport-futsal'), deep: token('sport-futsal-deep') },
          volleyball: { DEFAULT: token('sport-volleyball'), deep: token('sport-volleyball-deep') },
          basketball: { DEFAULT: token('sport-basketball'), deep: token('sport-basketball-deep') },
          badminton: { DEFAULT: token('sport-badminton'), deep: token('sport-badminton-deep') },
          pickleball: { DEFAULT: token('sport-pickleball'), deep: token('sport-pickleball-deep') },
          tennis: { DEFAULT: token('sport-tennis'), deep: token('sport-tennis-deep') },
          'table-tennis': {
            DEFAULT: token('sport-table-tennis'),
            deep: token('sport-table-tennis-deep'),
          },
          other: { DEFAULT: token('sport-other'), deep: token('sport-other-deep') },
        },
        surface: {
          DEFAULT: 'hsl(var(--surface))',
          raised: 'hsl(var(--surface-raised))',
        },
        night: {
          DEFAULT: token('night'),
          raised: token('night-raised'),
          text: token('night-text'),
          muted: token('night-muted'),
        },
        beam: token('beam'),
        lamp: token('lamp'),
        led: {
          DEFAULT: token('led'),
          glow: token('led-glow'),
          housing: token('led-housing'),
          dim: token('led-dim'),
        },
        metal: {
          hi: token('metal-hi'),
          mid: token('metal-mid'),
          lo: token('metal-lo'),
          ink: token('metal-ink'),
        },
        signal: token('signal'),
        glow: {
          people: token('glow-people'),
          ok: token('glow-ok'),
          warn: token('glow-warn'),
          info: token('glow-info'),
          bad: token('glow-bad'),
          gold: token('glow-gold'),
        },
        sticker: {
          sun: token('sticker-sun'),
          mint: token('sticker-mint'),
          paper: token('sticker-paper'),
          ink: token('sticker-ink'),
        },
        band: {
          '1': token('band-1'),
          '1-foreground': token('band-1-foreground'),
          '2': token('band-2'),
          '2-foreground': token('band-2-foreground'),
          '3': token('band-3'),
          '3-foreground': token('band-3-foreground'),
          '4': token('band-4'),
          '4-foreground': token('band-4-foreground'),
          '5': token('band-5'),
          '5-foreground': token('band-5-foreground'),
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
        heading: ['var(--font-display)', 'Impact', 'sans-serif'],
        // Condensed labels (Oswald 700): the latin face, then the Vietnamese one by unicode-range.
        label: ['var(--font-label)', 'var(--font-label-vi)', 'var(--font-body)', 'sans-serif'],
        // The LED clock: Share Tech Mono for digits and the colon only (no Vietnamese in it).
        led: ['var(--font-led)', 'var(--font-label)', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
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
    // The match card sizes itself by its own width (its .fl-wrap and .fl-card are query
    // containers): compact on a phone and in a narrow column, full on a wide card.
    plugin(({ addVariant }) => {
      addVariant('card-narrow', '@container (width < 27rem)')
      addVariant('card-wide', '@container (width >= 27rem)')
    }),
  ],
} satisfies Config
