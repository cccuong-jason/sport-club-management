'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { fieldClass } from '@/components/team/field'
import type { AccountProblem } from '@/lib/clerk-errors'
import { CODE_LENGTH, tidyCode } from '@/lib/reset-steps'

/** What a field says under itself: the problem (read out at once) or a hint. */
function useNote(problem: AccountProblem | null, hint?: ReactNode) {
  const t = useTranslations('Account.errors')
  const id = useId()
  const note = problem ? (
    <p id={id} role="alert" className="account-problem">
      {t(problem)}
    </p>
  ) : hint ? (
    <p id={id} className="account-hint">
      {hint}
    </p>
  ) : null
  return {
    note,
    aria: {
      'aria-invalid': problem ? (true as const) : undefined,
      'aria-describedby': note ? id : undefined,
    },
  }
}

/** Puts the focus in the field each time it is refused. `seen` changes with every try. */
export function useRefused(problem: AccountProblem | null, seen: number) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (problem) ref.current?.focus()
  }, [problem, seen])
  return ref
}

type FieldProps = {
  label: string
  problem: AccountProblem | null
  hint?: ReactNode
  value: string
  onChange: (value: string) => void
  inputRef?: Ref<HTMLInputElement>
}

export function EmailField({
  label,
  problem,
  hint,
  value,
  onChange,
  inputRef,
  autoComplete = 'username',
}: FieldProps & { autoComplete?: 'username' | 'email' }) {
  const id = useId()
  const { note, aria } = useNote(problem, hint)
  return (
    <div className="account-field">
      <label htmlFor={id}>{label}</label>
      <input
        {...aria}
        ref={inputRef}
        id={id}
        name="email"
        type="email"
        inputMode="email"
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        className={fieldClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {note}
    </div>
  )
}

/** The code from a message: digits only, and a pasted "123 456" fits. `free` is for a saved backup code. */
export function CodeField({
  label,
  problem,
  hint,
  value,
  onChange,
  inputRef,
  free = false,
  boxes = false,
}: FieldProps & {
  free?: boolean
  /** A box for each digit. It stays one real field, so typing, pasting and the phone's own fill work. */
  boxes?: boolean
}) {
  const id = useId()
  const { note, aria } = useNote(problem, hint)
  const field = (
    <input
      {...aria}
      ref={inputRef}
      id={id}
      name="code"
      type="text"
      inputMode={free ? 'text' : 'numeric'}
      autoComplete="one-time-code"
      autoCapitalize="none"
      spellCheck={false}
      placeholder={free || boxes ? undefined : '0'.repeat(CODE_LENGTH)}
      className={boxes ? undefined : free ? fieldClass : `${fieldClass} account-code`}
      value={value}
      onChange={(e) => onChange(free ? e.target.value : tidyCode(e.target.value))}
    />
  )
  return (
    <div className="account-field">
      <label htmlFor={id}>{label}</label>
      {boxes ? (
        <div className="code-boxes">
          {field}
          {Array.from({ length: CODE_LENGTH }, (_, i) => (
            <span key={i} aria-hidden data-next={i === value.length || undefined}>
              {value[i]}
            </span>
          ))}
        </div>
      ) : (
        field
      )}
      {note}
    </div>
  )
}

export function PasswordField({
  label,
  problem,
  hint,
  value,
  onChange,
  inputRef,
  autoComplete = 'new-password',
}: FieldProps & { autoComplete?: 'new-password' | 'current-password' }) {
  const t = useTranslations('Account.fields')
  const id = useId()
  const [shown, setShown] = useState(false)
  const { note, aria } = useNote(problem, hint)
  return (
    <div className="account-field">
      <label htmlFor={id}>{label}</label>
      <div className="account-password">
        <input
          {...aria}
          ref={inputRef}
          id={id}
          name={autoComplete}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          className={fieldClass}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          aria-label={t(shown ? 'hidePassword' : 'showPassword')}
          onClick={() => setShown(!shown)}
        >
          {t(shown ? 'hide' : 'show')}
        </button>
      </div>
      {note}
    </div>
  )
}

/** For password managers: whose password this is. */
export function AccountName({ email }: { email: string }) {
  return (
    <input
      type="email"
      name="username"
      autoComplete="username"
      value={email}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      className="sr-only"
    />
  )
}

/** Seconds until `at`, counted down on the screen. */
export function useSecondsUntil(at: number): number {
  const [now, setNow] = useState(() => Date.now())
  const left = Math.max(0, Math.ceil((at - now) / 1000))
  useEffect(() => {
    setNow(Date.now())
    if (at <= Date.now()) return
    const timer = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= at) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [at])
  return left
}

/** "Send the code again", with its wait. */
export function Resend({
  readyAt,
  busy,
  onSend,
}: {
  readyAt: number
  busy: boolean
  onSend: () => void
}) {
  const t = useTranslations('Account.fields')
  const left = useSecondsUntil(readyAt)
  return (
    <button
      type="button"
      className="btn btn-secondary"
      // Still in the tab order while it waits, so the focus is not lost.
      aria-disabled={left > 0 || busy}
      onClick={() => left === 0 && !busy && onSend()}
    >
      {left > 0 ? t('resendIn', { seconds: left }) : t('resend')}
    </button>
  )
}
