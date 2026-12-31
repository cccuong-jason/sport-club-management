'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Icon } from '@/components/icons/Icon'
import { Panel } from '@/components/layout/parts'
import { SheetButton } from '@/components/layout/Sheet'
import { Field } from '@/components/play/Field'
import { AddMemberForm } from '@/components/team/AddMemberForm'
import { Link } from '@/i18n/routing'
import { shortNames } from '@/lib/squad'
import type { TeamMember } from './types'

/** Captains first, then who is going; names keep core's order. */
const rank = (m: TeamMember) => (m.role === 'admin' ? 0 : m.attendance === 'going' ? 1 : 2)

/** A team this big is searched, a smaller one is seen at a glance. */
export const SEARCH_FROM = 11

const TEE = 'M14 4 4 11l5 9 4-2.5V42h20V17.5l4 2.5 5-9-10-7c-2 5-16 5-18 0Z'

/** The team's people, a shirt each; one opens the person's page, where an admin changes things. */
export function TeamList({ members, isAdmin }: { members: TeamMember[]; isAdmin: boolean }) {
  const t = useTranslations('Team')
  const tl = useTranslations('Lead.team')
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const all = members
    .filter((m) => m.status !== 'pending_approval')
    .sort((a, b) => rank(a) - rank(b))
  const short = new Map(shortNames(all.map((m) => m.name)).map((n, i) => [all[i]!.userId, n]))
  const people = all.filter(
    (m) =>
      !q ||
      m.name.toLowerCase().includes(q) ||
      (m.ownPosition ?? m.position)?.toLowerCase().includes(q),
  )

  return (
    <Panel
      id="members"
      title={t('list.title')}
      text={tl(isAdmin ? 'members' : 'people')}
      aside={
        isAdmin && (
          <SheetButton
            title={t('add.title')}
            text={tl('addMember')}
            label={
              <>
                <Icon name="plus" className="size-[1.1875rem]" />
                {t('hero.addMember')}
              </>
            }
          >
            <AddMemberForm />
          </SheetButton>
        )
      }
    >
      {all.length >= SEARCH_FROM && (
        <div className="mt-3">
          <Field
            type="search"
            label={t('list.searchLabel')}
            placeholder={t('list.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}
      {people.length > 0 ? (
        <ul className="squad">
          {people.map((m) => (
            <li key={m.userId}>
              <Link
                href={`/team/${m.userId}`}
                className="squad-one"
                data-away={m.status !== 'active' || undefined}
                data-attendance={m.attendance === 'going' ? 'going' : undefined}
              >
                <span className="squad-mark" aria-hidden>
                  {m.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a small file of our own storage
                    <img src={m.photoUrl} alt="" loading="lazy" />
                  ) : (
                    <svg viewBox="0 0 46 46">
                      <path d={TEE} />
                      <text x="23" y="32">
                        {m.name.trim().charAt(0).toUpperCase()}
                      </text>
                    </svg>
                  )}
                  {m.attendance === 'going' && (
                    <span className="squad-going">
                      <Icon upright name="check" />
                    </span>
                  )}
                </span>
                <span className="squad-name" aria-hidden>
                  {short.get(m.userId)}
                </span>
                {m.status !== 'active' && (
                  <span className="squad-state">{t(`status.${m.status}`)}</span>
                )}
                <span className="sr-only">
                  {[m.name, m.attendance && t(`attendance.${m.attendance}`)]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="panel-note mt-3">{t('list.noMatch')}</p>
      )}
      {people.some((m) => m.attendance === 'going') && (
        <p className="squad-key panel-note" data-attendance="going">
          <span className="squad-going" aria-hidden>
            <Icon upright name="check" />
          </span>
          {t('attendance.going')}
        </p>
      )}
    </Panel>
  )
}
