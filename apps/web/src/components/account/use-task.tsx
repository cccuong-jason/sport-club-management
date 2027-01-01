import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { accountProblem, PROOF_CLOSED, type AccountProblem } from '@/lib/clerk-errors'

/** One thing at a time, with the last problem and the last good news of its section. */
export function useTask() {
  const t = useTranslations('Account.errors')
  const [state, set] = useState<{
    busy: boolean
    problem: AccountProblem | null
    seen: number
    done: string | null
  }>({ busy: false, problem: null, seen: 0, done: null })
  const running = useRef(false)
  const refuse = (problem: AccountProblem) =>
    set((s) => ({ busy: false, problem, seen: s.seen + 1, done: null }))
  /** `body` answers with a problem, a sentence to show, or nothing. */
  async function run(body: () => Promise<{ error?: unknown; done?: string } | void>) {
    if (running.current) return
    running.current = true
    set((s) => ({ ...s, busy: true, problem: null, done: null }))
    try {
      const r = await body()
      if (r?.error && r.error !== PROOF_CLOSED) refuse(accountProblem(r.error))
      else set((s) => ({ ...s, busy: false, done: r?.done ?? null }))
    } catch (e) {
      refuse(accountProblem(e))
    } finally {
      running.current = false
    }
  }
  /** For a section without a field of its own to say it under. */
  const words = (
    <>
      {state.problem && (
        <p role="alert" className="account-problem">
          {t(state.problem)}
        </p>
      )}
      <p role="status" className="account-done">
        {state.done}
      </p>
    </>
  )
  return { ...state, run, refuse, words }
}
