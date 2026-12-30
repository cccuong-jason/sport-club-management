/**
 * A short phone (360 by 640): the whole of sign-up down to its button is seen without scrolling. The form takes
 * the width the page gives it, so no title breaks, and less air; the banner is a little lower (`.auth-court`, same query).
 */
export const SHORT_PHONE = '@media (max-width: 639.98px) and (max-height: 700px)'

/**
 * Clerk's form in this app's colours, corners and type (ADR 0064): on the page itself, without a card
 * of its own. A new account goes to `/welcome`; whoever came for a page (`redirect_url`) goes there.
 */
export const CLERK_LOOK = {
  variables: {
    colorPrimary: 'hsl(var(--action))',
    colorPrimaryForeground: 'hsl(var(--action-foreground))',
    colorForeground: 'hsl(var(--foreground))',
    colorMutedForeground: 'hsl(var(--muted-foreground))',
    colorBackground: 'hsl(var(--background))',
    colorInput: 'hsl(var(--surface))',
    colorInputForeground: 'hsl(var(--foreground))',
    colorNeutral: 'hsl(var(--foreground))',
    colorDanger: 'hsl(var(--danger))',
    borderRadius: 'var(--radius)',
    fontFamily: 'var(--font-body), sans-serif',
  },
  elements: {
    // The card cuts off what is outside it: 4 px at its sides are for the edges and focus rings of the fields.
    rootBox: {
      width: '100%',
      maxWidth: '26rem',
      [SHORT_PHONE]: { width: 'calc(100% + 0.5rem)' },
    },
    cardBox: { width: '100%', maxWidth: '100%', border: 'none', boxShadow: 'none' },
    // No ground of its own: its corner would cut into the picture above it on a phone.
    card: {
      border: 'none',
      boxShadow: 'none',
      background: 'none',
      [SHORT_PHONE]: { padding: '1.75rem 0.25rem', gap: '1.5rem' },
    },
    headerTitle: {
      fontFamily: 'var(--font-num), var(--font-body), sans-serif',
      fontSize: '1.75rem',
      fontWeight: 800,
      [SHORT_PHONE]: { fontSize: '1.5rem' },
    },
    main: { [SHORT_PHONE]: { gap: '1.25rem' } },
    form: { [SHORT_PHONE]: { gap: '1.5rem' } },
    formFieldInput: { minHeight: '3.375rem', fontSize: '1.0625rem' },
    formButtonPrimary: { minHeight: '3.375rem', fontSize: '1rem', boxShadow: 'none' },
    socialButtonsBlockButton: { minHeight: '3.375rem', boxShadow: 'none' },
    footer: { background: 'none' },
    // The page has its own link, there before a password is typed (ADR 0069): one way, not two.
    formFieldAction__password: { display: 'none' },
  },
}
