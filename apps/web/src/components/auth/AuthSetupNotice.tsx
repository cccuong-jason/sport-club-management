import { Link } from '@/i18n/routing'

const WHAT = {
  'sign-in': 'Sign in',
  'sign-up': 'Sign up',
  'forgot-password': 'Resetting a password',
}

/** Development only: the forms need Clerk's keys. */
export function AuthSetupNotice({ mode }: { mode: keyof typeof WHAT }) {
  return (
    // On a phone as far from the picture as the title of Clerk's card.
    <div className="w-full max-w-md max-lg:pt-9">
      <h1 className="page-title">{WHAT[mode]} requires Clerk configuration</h1>
      <p className="mt-3">
        The app is running in fallback mode because Clerk environment variables are not set. Add
        real Clerk keys in your local env override to turn on signing in.
      </p>
      <div className="mt-5 rounded-panel bg-surface p-5 break-all font-mono text-sm">
        <div>NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_...</div>
        <div>CLERK_SECRET_KEY=sk_...</div>
      </div>
      <Link href="/" className="btn btn-primary mt-6">
        Back to home
      </Link>
    </div>
  )
}
