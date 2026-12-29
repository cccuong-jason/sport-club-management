'use client'

import '@/styles/account.css'
import { useLocale, useTranslations } from 'next-intl'
import { useId, useState, type FormEvent } from 'react'
import {
  deleteAccountAction,
  finishDeletionAction,
} from '@/app/[locale]/(main)/profile/account/actions'
import type { AccountHooks } from './ports'
import { useProof } from './use-proof'

/** Leaves for good: the provider's sign-out may fail, for the person it signs out is gone. */
async function leave(signOut: (path: string) => Promise<void>, path: string) {
  await signOut(path).catch(() => undefined)
  window.location.assign(path)
}

/** The last yes before the account goes. What goes and what stays is said above, by the server. */
export function DeleteAccount({ hooks, signInHref }: { hooks: AccountHooks; signInHref: string }) {
  const t = useTranslations('Account.delete')
  const ta = useTranslations('Actions')
  const locale = useLocale()
  const { account, port } = hooks.useAccount()
  // Before the provider has loaded it cannot ask who this is, or sign them out.
  const waiting = account === null
  const { prove, dialog } = useProof(port, signInHref)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || waiting) return
    if (!sure) return setProblem(t('sureFirst'))
    setBusy(true)
    setProblem(null)
    try {
      let r = await deleteAccountAction()
      if (r.code === 'accountVerifyAgain') {
        if (!(await prove())) return setBusy(false)
        r = await deleteAccountAction()
      }
      if (r.success) return await leave(port.signOut, `/${locale}`)
      // Half done: that page finishes it.
      if (r.code === 'accountDeletionUnfinished')
        return window.location.assign(`/${locale}/account-problem`)
      setProblem(ta(r.code))
    } catch {
      // The answer was lost, so it may have happened: the page says which when it loads again.
      setProblem(t('noAnswer'))
    }
    setBusy(false)
  }

  return (
    <>
      <form noValidate className="account-step" onSubmit={submit}>
        <label className="account-sure">
          <input
            type="checkbox"
            checked={sure}
            aria-describedby={problem ? problemId : undefined}
            onChange={(e) => {
              setSure(e.target.checked)
              setProblem(null)
            }}
          />
          <span>{t('sure')}</span>
        </label>
        {problem && (
          <p id={problemId} role="alert" className="account-problem">
            {problem}
          </p>
        )}
        <button type="submit" className="btn btn-primary" aria-disabled={busy || waiting}>
          {t(busy ? 'deleting' : 'go')}
        </button>
      </form>
      {dialog}
    </>
  )
}

/** The way on for somebody who is signed in but has no account here. */
export function ProblemActions({
  hooks,
  retry,
  signInHref,
}: {
  hooks: AccountHooks
  /** The deletion is only half done. */
  retry: boolean
  signInHref: string
}) {
  const t = useTranslations('Account.problem')
  const ta = useTranslations('Actions')
  const locale = useLocale()
  const { account, port } = hooks.useAccount()
  // Signed out before the provider has loaded, the browser would keep the old session's cookie.
  const waiting = account === null
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function finish() {
    if (busy || waiting) return
    setBusy(true)
    setProblem(null)
    try {
      const r = await finishDeletionAction()
      if (r.success) return await leave(port.signOut, `/${locale}`)
      setProblem(ta(r.code))
    } catch {
      setProblem(ta('unexpected'))
    }
    setBusy(false)
  }
  return (
    <div className="account-actions">
      {problem && (
        <p role="alert" className="account-problem">
          {problem}
        </p>
      )}
      {retry && (
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={busy || waiting}
          onClick={() => void finish()}
        >
          {t(busy ? 'finishing' : 'finish')}
        </button>
      )}
      <button
        type="button"
        className={retry ? 'btn btn-secondary' : 'btn btn-primary'}
        onClick={() => void leave(port.signOut, retry ? `/${locale}` : signInHref)}
      >
        {t(retry ? 'signOut' : 'signInOther')}
      </button>
    </div>
  )
}
