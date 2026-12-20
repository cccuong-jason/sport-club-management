import { redirect } from 'next/navigation'

/** Pending requests are listed on "My teams" since ADR 0051. */
export default function PendingPage() {
  redirect('/teams')
}
