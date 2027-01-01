import type { ReactNode } from 'react'
import { requireAdmin, requireClub } from '@/lib/server/session'

/*
 * Layouts for a segment whose `loading.tsx` streams: a redirect inside it comes after the first HTML and
 * breaks the page for a moment (React error 310). A layout stands outside of it, so the answer is a real
 * redirect. The page still asks for itself, because a layout is not run again on every navigation.
 */
type Props = { children: ReactNode }

export async function ClubOnly({ children }: Props) {
  await requireClub()
  return children
}

export async function AdminOnly({ children }: Props) {
  await requireAdmin()
  return children
}
