'use client'

import '@/styles/account.css'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from '@/i18n/routing'
import type { AccountProblem } from '@/lib/clerk-errors'
import { PASSWORD_MIN } from '@/lib/reset-steps'
import { AccountName, CodeField, EmailField, PasswordField, Resend, useRefused } from './fields'
import type { SignInHooks } from './ports'
import { useReset } from './use-reset'

type StepProps = { problem: AccountProblem | null; seen: number; busy: boolean }

/** One step: its title takes the focus when the step changes, so a screen reader hears where it is. */
function Step({
  title,
  body,
  focus,
  onSubmit,
  children,
}: {
  title: string
  body?: ReactNode
  focus: boolean
  onSubmit?: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) ref.current?.focus()
  }, [focus])
  const head = (
    <>
      <h1 ref={ref} tabIndex={-1} className="account-title">
        {title}
      </h1>
      {body && <p className="account-lead">{body}</p>}
    </>
  )
  return onSubmit ? (
    <form
      noValidate
      className="account-step"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      {head}
      {children}
    </form>
  ) : (
    <div className="account-step">
      {head}
      {children}
    </div>
  )
}

function EmailStep({
  known,
  focus,
  signInHref,
  onSend,
  ...p
}: StepProps & {
  known: string
  focus: boolean
  signInHref: string
  onSend: (email: string) => void
}) {
  const t = useTranslations('Account.reset')
  const tf = useTranslations('Account.fields')
  const [email, setEmail] = useState(known)
  const ref = useRefused(p.problem, p.seen)
  return (
    <Step
      title={t('email.title')}
      body={t('email.body')}
      focus={focus}
      onSubmit={() => onSend(email)}
    >
      <EmailField
        label={tf('email')}
        problem={p.problem}
        value={email}
        onChange={setEmail}
        inputRef={ref}
      />
      <button type="submit" className="btn btn-primary" aria-disabled={p.busy}>
        {p.busy ? t('email.sending') : t('email.send')}
      </button>
      <div className="account-aside">
        <p>{t('google')}</p>
        <a href={signInHref} className="btn btn-secondary">
          {t('toSignIn')}
        </a>
      </div>
    </Step>
  )
}

function CodeStep({
  email,
  resendAt,
  signInHref,
  onVerify,
  onResend,
  onAnother,
  ...p
}: StepProps & {
  email: string
  resendAt: number
  signInHref: string
  onVerify: (code: string) => void
  onResend: () => void
  onAnother: () => void
}) {
  const t = useTranslations('Account.reset')
  const tf = useTranslations('Account.fields')
  const [code, setCode] = useState('')
  const ref = useRefused(p.problem, p.seen)
  return (
    <Step
      title={t('code.title')}
      body={t.rich('code.body', { email, b: (c) => <b>{c}</b> })}
      focus
      onSubmit={() => onVerify(code)}
    >
      <CodeField
        label={tf('code')}
        problem={p.problem}
        value={code}
        onChange={setCode}
        inputRef={ref}
      />
      <button type="submit" className="btn btn-primary" aria-disabled={p.busy}>
        {p.busy ? t('checking') : t('code.check')}
      </button>
      <div className="account-aside">
        <h2>{t('code.missing')}</h2>
        <p>{t('code.missingBody')}</p>
        <p>{t('google')}</p>
        <div className="account-actions">
          <Resend readyAt={resendAt} busy={p.busy} onSend={onResend} />
          <button type="button" className="btn btn-secondary" onClick={onAnother}>
            {t('code.another')}
          </button>
          <a href={signInHref} className="btn btn-secondary">
            {t('toSignIn')}
          </a>
        </div>
      </div>
    </Step>
  )
}

function PasswordStep({
  email,
  onSave,
  ...p
}: StepProps & { email: string; onSave: (password: string) => void }) {
  const t = useTranslations('Account.reset')
  const tf = useTranslations('Account.fields')
  const [password, setPassword] = useState('')
  const ref = useRefused(p.problem, p.seen)
  return (
    <Step
      title={t('password.title')}
      body={t('password.body')}
      focus
      onSubmit={() => onSave(password)}
    >
      <AccountName email={email} />
      <PasswordField
        label={tf('newPassword')}
        problem={p.problem}
        hint={tf('passwordHint', { min: PASSWORD_MIN })}
        value={password}
        onChange={setPassword}
        inputRef={ref}
      />
      <button type="submit" className="btn btn-primary" aria-disabled={p.busy}>
        {p.busy ? t('password.saving') : t('password.save')}
      </button>
    </Step>
  )
}

function SecondStep({
  reset,
  signInHref,
}: {
  reset: ReturnType<typeof useReset>
  signInHref: string
}) {
  const t = useTranslations('Account.reset')
  const tf = useTranslations('Account.fields')
  const way = reset.second!.way
  const [code, setCode] = useState('')
  const ref = useRefused(reset.problem, reset.seen)
  const sent = way === 'email_code' || way === 'phone_code'
  return (
    <Step
      title={t('second.title')}
      body={t(`second.ways.${way}`)}
      focus
      onSubmit={() => reset.verifySecond(code)}
    >
      <CodeField
        key={way}
        label={tf('code')}
        free={way === 'backup_code'}
        problem={reset.problem}
        value={code}
        onChange={setCode}
        inputRef={ref}
      />
      <button type="submit" className="btn btn-primary" aria-disabled={reset.busy}>
        {reset.busy ? t('checking') : t('code.check')}
      </button>
      <div className="account-actions">
        {sent && (
          <Resend
            readyAt={reset.secondResendAt}
            busy={reset.busy}
            onSend={() => reset.changeWay(way)}
          />
        )}
        {reset.otherWays.map((w) => (
          <button
            key={w}
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setCode('')
              void reset.changeWay(w)
            }}
          >
            {t(`second.use.${w}`)}
          </button>
        ))}
        <a href={signInHref} className="btn btn-secondary">
          {t('toSignIn')}
        </a>
      </div>
    </Step>
  )
}

/** While Clerk's script loads, or the next page. If that takes too long, what to do about it. */
function Waiting({ text }: { text: string }) {
  const t = useTranslations('Account.reset')
  const [long, setLong] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 10_000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className="account-step">
      <p role="status" className="account-lead">
        {long ? t('slow') : text}
      </p>
      {long && (
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          {t('reload')}
        </button>
      )}
    </div>
  )
}

/**
 * A forgotten password: email, code, new password, signed in. `target` is a path of this app that the
 * server has checked; the way out is a full page load, so nothing of the old session stays in memory.
 */
export function ForgotPassword({
  hooks,
  target,
  signInHref,
}: {
  hooks: SignInHooks
  target: string
  signInHref: string
}) {
  const t = useTranslations('Account.reset')
  const router = useRouter()
  const leave = (path: string) => (decorate?: (url: string) => string) =>
    window.location.assign(decorate ? decorate(path) : path)
  const reset = useReset({
    hooks,
    goOn: leave(target),
    unfinished: leave(signInHref),
    signedIn: () => router.replace('/home'),
  })
  const { step, problem, seen, busy } = reset
  // The first step does not take the focus of a page that has just opened.
  const moved = useRef(false)
  if (step === 'code') moved.current = true

  if (step === null || step === 'leaving')
    return <Waiting text={t(step === null ? 'loading' : 'leaving')} />
  const shared = { problem, seen, busy }
  if (step === 'email')
    return (
      <EmailStep
        {...shared}
        focus={moved.current && !problem}
        known={reset.known}
        signInHref={signInHref}
        onSend={reset.send}
      />
    )
  if (step === 'code')
    return (
      <CodeStep
        // A new code is a new start: an empty field, and the title is read again.
        key={reset.asked!.sentAt}
        {...shared}
        email={reset.asked!.email}
        resendAt={reset.resendAt}
        signInHref={signInHref}
        onVerify={reset.verify}
        onResend={() => reset.send(reset.asked!.email)}
        onAnother={reset.another}
      />
    )
  if (step === 'password')
    return (
      <PasswordStep {...shared} email={reset.asked?.email ?? reset.known} onSave={reset.save} />
    )
  if (step === 'second') return <SecondStep reset={reset} signInHref={signInHref} />
  return (
    <Step title={t('elsewhere.title')} focus body={t('elsewhere.body')}>
      <a href={signInHref} className="btn btn-primary">
        {t('toSignIn')}
      </a>
    </Step>
  )
}
