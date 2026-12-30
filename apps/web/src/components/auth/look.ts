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
    rootBox: { width: '100%', maxWidth: '26rem' },
    cardBox: { width: '100%', maxWidth: '100%', border: 'none', boxShadow: 'none' },
    // No ground of its own: its corner would cut into the picture above it on a phone.
    card: { border: 'none', boxShadow: 'none', background: 'none' },
    headerTitle: {
      fontFamily: 'var(--font-num), var(--font-body), sans-serif',
      fontSize: '1.75rem',
      fontWeight: 800,
    },
    formFieldInput: { minHeight: '3.375rem', fontSize: '1.0625rem' },
    formButtonPrimary: { minHeight: '3.375rem', fontSize: '1rem', boxShadow: 'none' },
    socialButtonsBlockButton: { minHeight: '3.375rem', boxShadow: 'none' },
    footer: { background: 'none' },
    // The page has its own link, there before a password is typed (ADR 0069): one way, not two.
    formFieldAction__password: { display: 'none' },
  },
}
