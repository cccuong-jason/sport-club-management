'use client'

import { useRef, useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { submitVote } from '@/app/[locale]/(main)/voting/actions'
import { Dock, Panel } from '@/components/layout/parts'
import { Field } from '@/components/play/Field'
import { useActionToast } from '@/hooks/use-action'

interface Props {
  matchId: string
  /** Active members the voter may pick (already excludes the voter). */
  members: Array<{ userId: string; name: string }>
  /** The page's first panel: the match and what is asked. */
  head: React.ReactNode
  /** What else the page shows, under the three places. */
  children?: React.ReactNode
}

/** Preset reasons. The ballot stores these ids; labels are `Voting.form.reasons.<id>`. */
const REASON_OPTIONS = ['defending', 'saves', 'spirit', 'skill', 'playmaking', 'scoring'] as const
const RANKS = [
  ['first', 3],
  ['second', 2],
  ['third', 1],
] as const
type Rank = (typeof RANKS)[number][0]
type Pick = { playerId: string; reasons: string[]; other: string }
const NOBODY: Pick = { playerId: '', reasons: [], other: '' }

/** Three places, a panel each; the reasons are asked once somebody is picked. The dock sends the vote. */
export function VotingForm({ matchId, members, head, children }: Props) {
  const t = useTranslations('Voting.form')
  const show = useActionToast()
  const [votes, setVotes] = useState<Record<Rank, Pick>>({
    first: NOBODY,
    second: NOBODY,
    third: NOBODY,
  })
  const [pending, start] = useTransition()
  const confirm = useRef<HTMLDialogElement>(null)
  const set = (rank: Rank, change: Partial<Pick>) =>
    setVotes((v) => ({ ...v, [rank]: { ...v[rank], ...change } }))
  const pickedElsewhere = (rank: Rank, id: string) =>
    RANKS.some(([r]) => r !== rank && votes[r].playerId === id)

  const ask = () => {
    if (RANKS.some(([r]) => !votes[r].playerId)) toast.error(t('pickThree'))
    else confirm.current?.showModal()
  }
  const send = () => {
    const data = new FormData()
    for (const [r] of RANKS) {
      data.append(r, votes[r].playerId)
      data.append(`${r}Reasons`, JSON.stringify(votes[r].reasons))
      data.append(`${r}OtherReason`, votes[r].other)
    }
    start(async () => {
      const result = await submitVote(matchId, data)
      confirm.current?.close()
      show(result)
    })
  }

  return (
    <div className="with-dock">
      <div className="panels">
        {head}
        {RANKS.map(([rank, points]) => {
          const vote = votes[rank]
          const title = t(`rank.${rank}`)
          return (
            <Panel
              key={rank}
              id={`vote-${rank}`}
              title={title}
              aside={<span className="info-value">{t('rankPoints', { points })}</span>}
            >
              <div className="mt-3">
                <Field
                  as="select"
                  label={
                    <>
                      {t('pickPlayer')}
                      <span className="sr-only">: {title}</span>
                    </>
                  }
                  value={vote.playerId}
                  onChange={(e) => set(rank, { playerId: e.target.value })}
                >
                  <option value="">{t('pickPlaceholder')}</option>
                  {members.map((m) => (
                    <option
                      key={m.userId}
                      value={m.userId}
                      disabled={pickedElsewhere(rank, m.userId)}
                    >
                      {m.name} {pickedElsewhere(rank, m.userId) ? t('alreadyPicked') : ''}
                    </option>
                  ))}
                </Field>
              </div>
              {vote.playerId && (
                <fieldset className="mt-4 min-w-0">
                  <legend className="panel-note mt-0">{t('reasonQuestion')}</legend>
                  <div className="reasons">
                    {REASON_OPTIONS.map((reason) => (
                      <label key={reason}>
                        <input
                          type="checkbox"
                          checked={vote.reasons.includes(reason)}
                          onChange={(e) =>
                            set(rank, {
                              reasons: e.target.checked
                                ? [...vote.reasons, reason]
                                : vote.reasons.filter((r) => r !== reason),
                            })
                          }
                        />
                        <span>{t(`reasons.${reason}`)}</span>
                      </label>
                    ))}
                  </div>
                  <div className="mt-2">
                    <Field
                      label={t('other')}
                      placeholder={t('otherPlaceholder')}
                      value={vote.other}
                      onChange={(e) => set(rank, { other: e.target.value })}
                    />
                  </div>
                </fieldset>
              )}
            </Panel>
          )
        })}
        <Panel id="rules" title={t('rules')} text={t('note')} />
        {children}
      </div>
      <Dock label={t('title')}>
        <button type="button" className="btn btn-primary" onClick={ask}>
          {t('submit')}
        </button>
      </Dock>
      <dialog ref={confirm} aria-labelledby="confirm-vote" className="sheet-dialog">
        <h2 id="confirm-vote" className="panel-title">
          {t('confirmTitle')}
        </h2>
        <ol className="tasks">
          {RANKS.map(([rank]) => (
            <li key={rank}>
              <span className="panel-note mt-0">{t(`rank.${rank}`)}</span>
              <span className="font-semibold">
                {members.find((m) => m.userId === votes[rank].playerId)?.name}
              </span>
            </li>
          ))}
        </ol>
        <p className="panel-note mt-3">{t('confirmDescription')}</p>
        <div className="sheet-actions">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={send}>
            {t('confirm')}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => confirm.current?.close()}>
            {t('cancel')}
          </button>
        </div>
      </dialog>
    </div>
  )
}
