import { redirect } from 'next/navigation'

/** The season table replaced the old global leaderboard. */
export default function LeaderboardPage() {
  redirect('/seasons')
}
