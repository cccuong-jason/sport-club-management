import { redirect } from 'next/navigation'

/** Adding members (by email, with a real membership) lives on the team page now. */
export default function InvitePage() {
  redirect('/team')
}
