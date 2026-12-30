'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { MemberCard } from '@/components/team/MemberCard'
import { AddMemberForm } from '@/components/team/AddMemberForm'
import { fieldClass } from './field'
import type { TeamMember } from './types'

/** Captains first, then who is going; names keep core's order. */
const rank = (m: TeamMember) => (m.role === 'admin' ? 0 : m.attendance === 'going' ? 1 : 2)

/** The team's people: join requests first (admins), then everyone, with a search. */
export function TeamList({
  members,
  isAdmin,
  currentUserId,
}: {
  members: TeamMember[]
  isAdmin: boolean
  currentUserId: string
}) {
  const t = useTranslations('Team.list')
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const found = members.filter(
    (m) =>
      !q ||
      m.name.toLowerCase().includes(q) ||
      (m.ownPosition ?? m.position)?.toLowerCase().includes(q),
  )
  const waiting = isAdmin ? found.filter((m) => m.status === 'pending_approval') : []
  const people = found
    .filter((m) => m.status !== 'pending_approval')
    .sort((a, b) => rank(a) - rank(b))
  const list = (items: TeamMember[]) => (
    <ul className="people">
      {items.map((m) => (
        <MemberCard key={m.userId} member={m} isAdmin={isAdmin} currentUserId={currentUserId} />
      ))}
    </ul>
  )

  return (
    <>
      {waiting.length > 0 && (
        <section aria-labelledby="requests">
          <h2 id="requests" className="section-title mb-4">
            {t('pending')}
          </h2>
          {list(waiting)}
        </section>
      )}
      <section aria-labelledby="members">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h2 id="members" className="section-title">
            {t('title')}
          </h2>
          <input
            type="search"
            aria-label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            className={`${fieldClass} sm:max-w-72`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {people.length > 0 ? (
          list(people)
        ) : (
          <p className="rounded-panel bg-surface px-5 py-5 text-muted-foreground">{t('noMatch')}</p>
        )}
      </section>
      {isAdmin && <AddMemberForm />}
    </>
  )
}
