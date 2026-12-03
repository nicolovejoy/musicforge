/** @type {import('tailwindcss').Config} */
export default {
  future: { hoverOnlyWhenSupported: true },
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Instrument Sans Variable"', '"Instrument Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        'alto': '#9b59b6',
        'baritone': '#27ae60',
        'standard': '#95a5a6',
        'all-keys': '#3498db',
        // Forge palette - muted ember/molten metal.
        // Literal ramp: theme-independent, still the source of the accent
        // tokens below. Prefer `accent` for chrome so light mode can move it.
        'forge': {
          400: '#d4714a', // subtle glow
          500: '#c45a2c', // main accent
          600: '#a34a24', // hover/pressed
          700: '#8a3d1e', // darker
        },

        // ---- Theme tokens (#268 phase 2) -------------------------------
        // Backed by the custom properties in src/styles/theme.css, which is
        // where the values and the light set live. Utilities: bg-surface,
        // bg-surface-hover / -solid / -raised / -active, bg-panel,
        // bg-panel-raised, bg-deep, bg-ground / text-ground, border-line, border-line-strong,
        // border-line-hover, text-ink / -strong / -muted / -dim / -faint /
        // -hover, text-on-accent, text-accent, bg-accent-strong,
        // bg-accent-press, bg-accent-tint, border-accent-line, text-danger,
        // bg-danger-strong / -press / -tint, border-danger-line, text-live,
        // bg-live-tint, border-live-line, text-pref, bg-chrome, shadow-panel.
        // Opacity modifiers (`bg-surface/50`) do NOT work on these — the value
        // is a var(), not a channel triple. Reach for a token that already
        // carries the alpha you need.
        'surface': {
          DEFAULT: 'var(--mf-surface)',
          hover: 'var(--mf-surface-hover)',
          solid: 'var(--mf-surface-solid)',
          raised: 'var(--mf-surface-raised)',
          active: 'var(--mf-surface-active)',
        },
        // Opaque panel depths (bg-panel, bg-panel-raised, bg-deep). Distinct
        // from `shadow-panel`, which is the elevation on the boxShadow scale.
        'panel': {
          DEFAULT: 'var(--mf-panel)',
          raised: 'var(--mf-panel-raised)',
        },
        'deep': 'var(--mf-deep)',
        'ground': 'var(--mf-ground)',
        'line': {
          DEFAULT: 'var(--mf-border)',
          strong: 'var(--mf-border-strong)',
          hover: 'var(--mf-border-hover)',
        },
        'ink': {
          DEFAULT: 'var(--mf-text)',
          strong: 'var(--mf-text-strong)',
          hover: 'var(--mf-text-hover)',
          muted: 'var(--mf-text-muted)',
          dim: 'var(--mf-text-dim)',
          faint: 'var(--mf-text-faint)',
          // Text on an opaque `bg-panel` popup that may open inside a
          // floating viewer ink scope (#719). Those scopes re-point every
          // tier above at the chart beneath; this one they leave alone.
          panel: 'var(--mf-panel-ink)',
        },
        // The BarStock chart's own ink (#698): dark on paper, the viewer's
        // historical greys on studio. Only ChartPreview and its print
        // siblings should reach for these.
        'chart': {
          lyric: 'var(--mf-chart-lyric)',
          lead: 'var(--mf-chart-lead)',
          chord: 'var(--mf-chart-chord)',
          slash: 'var(--mf-chart-slash)',
          section: 'var(--mf-chart-section)',
          // The paged sheet's footer and header separators (printLayouts.css).
          meta: 'var(--mf-chart-meta)',
        },
        // A label on a saturated fill. Stays white in every theme — reach for
        // `ink-strong` instead when the text sits on a neutral surface.
        'on-accent': 'var(--mf-on-accent)',
        'accent': {
          DEFAULT: 'var(--mf-accent)',
          strong: 'var(--mf-accent-strong)',
          press: 'var(--mf-accent-press)',
          tint: 'var(--mf-accent-tint)',
          line: 'var(--mf-accent-line)',
          // The ember as small text on a tint or under a photo wash
          // (`text-accent-ink`): darker than `accent` on paper, the same on studio.
          ink: 'var(--mf-accent-ink)',
        },
        'danger': {
          DEFAULT: 'var(--mf-danger)',
          strong: 'var(--mf-danger-strong)',
          press: 'var(--mf-danger-press)',
          tint: 'var(--mf-danger-tint)',
          line: 'var(--mf-danger-line)',
        },
        'live': {
          DEFAULT: 'var(--mf-live)',
          tint: 'var(--mf-live-tint)',
          line: 'var(--mf-live-line)',
        },
        'pref': 'var(--mf-pref)',
        'chrome': 'var(--mf-chrome)',
        // The keyboard focus ring (#421). The global `:focus-visible` rule in
        // index.css paints it; this exposure (`outline-focus`, `ring-focus`,
        // `border-focus`) is for the rare control that needs to draw its own.
        'focus': 'var(--mf-focus)',
      },
      boxShadow: {
        // The floating-panel elevation (type-ahead, popovers).
        panel: 'var(--mf-shadow)',
      },
      animation: {
        'fade-in': 'fadeIn 0.2s ease-out',
        'dice-roll': 'diceRoll 0.6s ease-in-out infinite',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        diceRoll: {
          '0%, 100%': { transform: 'rotate(0deg) scale(1)' },
          '25%': { transform: 'rotate(-15deg) scale(1.1)' },
          '50%': { transform: 'rotate(10deg) scale(0.95)' },
          '75%': { transform: 'rotate(-5deg) scale(1.05)' },
        },
      },
    },
  },
  plugins: [],
}
