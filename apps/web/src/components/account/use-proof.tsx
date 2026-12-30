'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { accountProblem, needsProof, PROOF_CLOSED, type AccountProblem } from '@/lib/clerk-errors'
import { CODE_LENGTH, RESEND_WAIT_MS } from '@/lib/reset-steps'
import { CodeField, PasswordField, Resend, useRefused } from './fields'
import type { AccountPort, Proof, ProofWay } from './ports'

/**
 * Asks who it is again, where that is needed. `guard` runs a call; if it is refused for want of a fresh proof, it asks for
 * one in `dialog` and runs the call once more. Closing the dialog answers PROOF_CLOSED.
 */
export function useProof(port: AccountPort, signInAgain: string) {
  const [ask, setAsk] = useState<((proved: boolean) => void) | null>(null)
  const prove = () => new Promise<boolean>((resolve) => setAsk(() => resolve))

  async function guard<T extends { error: unknown }>(
    call: () => Promise<T>,
  ): Promise<T | { error: unknown }> {
    const first = await call()
    if (!needsProof(first.error)) return first
    return (await prove()) ? call() : { error: PROOF_CLOSED }
  }

  const dialog: ReactNode = ask && (
    <ProofDialog
      port={port}
      signInAgain={signInAgain}
      onEnd={(proved) => {
        setAsk(null)
        ask(proved)
      }}
    />
  )
  return { guard, prove, dialog }
}

function ProofDialog({
  port,
  signInAgain,
  onEnd,
}: {
  port: AccountPort
  signInAgain: string
  onEnd: (proved: boolean) => void
}) {
  const t = useTranslations('Account.proof')
  const tf = useTranslations('Account.fields')
  const te = useTranslations('Account.errors')
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [proof, setProof] = useState<Proof | null>(null)
  const [way, setWay] = useState<ProofWay | null>(null)
  const [value, setValue] = useState('')
  const [sentAt, setSentAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [{ problem, seen }, setRefusal] = useState<{
    problem: AccountProblem | null
    seen: number
  }>({ problem: null, seen: 0 })
  const refuse = (p: AccountProblem | null) => setRefusal((r) => ({ problem: p, seen: r.seen + 1 }))
  const field = useRefused(problem, seen)
  const proved = useRef(false)
  const started = useRef(false)

  async function choose(next: ProofWay) {
    setWay(next)
    setValue('')
    refuse(null)
    if (next !== 'email_code' && next !== 'phone_code') return
    setBusy(true)
    const { error } = await port.proof.send(next)
    setBusy(false)
    if (error) refuse(accountProblem(error))
    else setSentAt(Date.now())
  }
  /** An attempt that is over at the provider leaves only a new sign-in; anything else is said. */
  function fail(error: unknown) {
    const p = accountProblem(error)
    if (p === 'startAgain') setWay(null)
    refuse(p === 'startAgain' ? null : p)
  }
  /** Shows what is asked next, or ends. */
  function go(next: Proof) {
    if (next.done) {
      proved.current = true
      dialog.current?.close()
      return
    }
    setProof(next)
    const [first] = next.ways
    if (first) void choose(first)
  }

  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
    if (started.current) return
    started.current = true
    void port.proof.start().then(({ error, proof: p }) => {
      if (p) go(p)
      else {
        setProof({ done: false, second: false, ways: [] })
        fail(error)
      }
    })
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The field appears after the dialog has taken the focus.
  useEffect(() => {
    if (way) field.current?.focus()
  }, [way, field])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !way) return
    if (way === 'password' ? !value : value.length < CODE_LENGTH)
      return refuse(way === 'password' ? 'passwordWrong' : 'codeShort')
    setBusy(true)
    refuse(null)
    const { error, proof: next } = await port.proof.give(way, value)
    setBusy(false)
    if (next) go(next)
    else fail(error)
  }

  const shared = { problem, value, onChange: setValue, inputRef: field }
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="sheet-dialog"
      onClose={() => onEnd(proved.current)}
    >
      <form noValidate className="account-step" onSubmit={submit}>
        <h2 id={titleId} className="account-title">
          {t('title')}
        </h2>
        {(way || !problem) && (
          <p className="account-lead">
            {!proof ? t('loading') : way ? t(`ways.${way}`) : t('none')}
          </p>
        )}
        {way === 'password' ? (
          <PasswordField
            {...shared}
            label={tf('currentPassword')}
            autoComplete="current-password"
          />
        ) : way ? (
          <CodeField key={way} {...shared} label={tf('code')} free={way === 'backup_code'} />
        ) : (
          problem && (
            <p role="alert" className="account-problem">
              {te(problem)}
            </p>
          )
        )}
        <div className="account-actions">
          {way && (
            <button type="submit" className="btn btn-primary" aria-disabled={busy}>
              {busy ? t('checking') : t('go')}
            </button>
          )}
          {(way === 'email_code' || way === 'phone_code') && (
            <Resend
              readyAt={sentAt ? sentAt + RESEND_WAIT_MS : 0}
              busy={busy}
              onSend={() => void choose(way)}
            />
          )}
          {proof?.ways
            .filter((w) => w !== way)
            .map((w) => (
              <button
                key={w}
                type="button"
                className="btn btn-secondary"
                onClick={() => void choose(w)}
              >
                {t(`use.${w}`)}
              </button>
            ))}
          {proof && !way && !problem && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void port.signOut(signInAgain)}
            >
              {t('signInAgain')}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => dialog.current?.close()}
          >
            {t('cancel')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
