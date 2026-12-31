'use client'

import '@/styles/account.css'
import { useTranslations } from 'next-intl'
import { lazy, Suspense, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { checkNewEmailAction, syncEmailAction } from '@/app/[locale]/(main)/profile/account/actions'
import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { accountProblem } from '@/lib/clerk-errors'
import { CODE_LENGTH, PASSWORD_MIN, RESEND_WAIT_MS } from '@/lib/reset-steps'
import { AccountName, CodeField, EmailField, PasswordField, Resend, useRefused } from './fields'
import type { Account, AccountHooks, AccountPort, EmailAddress } from './ports'
import { useProof } from './use-proof'
import { useTask } from './use-task'

// In the chunk of the bar's menus: a chunk of its own costs every page some bytes of the runtime.
const Devices = lazy(() => import(/* webpackChunkName: "menus" */ './Devices'))

/** One form is open at a time, so the page has one main button at most. */
type Open = 'email' | 'password' | null
type Form = { form: Open; setForm: (form: Open) => void }
type Guard = ReturnType<typeof useProof>['guard']
type PartProps = { account: Account; port: AccountPort; guard: Guard }

/** One way in: its drawing, its name and state in a row with its button, and what is open below. */
function Row({
  title,
  sign,
  state,
  action,
  children,
}: {
  title: string
  /** A file in public/sport. */
  sign: string
  state: ReactNode
  action?: ReactNode
  children?: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <div className="panel-row">
        <span className="panel-sign">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small versioned SVG */}
          <img src={`/sport/${sign}.v1.svg`} alt="" width={44} height={44} />
        </span>
        <div>
          <h3 id={id}>{title}</h3>
          <p>{state}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

const again = (code: string) => ({ error: { code } })

/* ---- email ------------------------------------------------------------------------------- */

function EmailPart({ account, port, guard, form, setForm }: PartProps & Form) {
  const t = useTranslations('Account.page.email')
  const tl = useTranslations('Lead.account')
  const tf = useTranslations('Account.fields')
  const waiting = account.others.find((e) => !e.verified) ?? null
  const extra = account.others.filter((e) => e.verified)
  // Asked for in this visit; an address left waiting by an earlier one is offered below.
  const [asked, setAsked] = useState<{ kind: 'closed' | 'address' } | { kind: 'code'; id: string }>(
    {
      kind: 'closed',
    },
  )
  const step = form === 'email' ? asked : ({ kind: 'closed' } as const)
  const setStep = (next: typeof asked) => {
    setAsked(next)
    setForm(next.kind === 'closed' ? null : 'email')
  }
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [sentAt, setSentAt] = useState(0)
  const task = useTask()
  const field = useRefused(task.problem, task.seen)
  const target = step.kind === 'code' ? account.others.find((e) => e.id === step.id) : undefined
  useEffect(() => {
    if (step.kind !== 'closed') field.current?.focus()
  }, [step.kind, field])

  async function sendTo(id: string) {
    const { error } = await guard(() => port.sendEmailCode(id))
    if (error) return { error }
    setCode('')
    setSentAt(Date.now())
    setStep({ kind: 'code', id })
  }
  const add = () =>
    task.run(async () => {
      const wanted = address.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wanted)) return again('form_param_format_invalid')
      if (wanted === account.primary?.address.toLowerCase()) return again('email_own')
      const known = account.others.find((e) => e.address.toLowerCase() === wanted)
      if (known?.verified) return use(known.id)
      if (known) return sendTo(known.id)
      const r = (await guard(() => port.addEmail(wanted))) as { error: unknown; id?: string }
      return r.id ? sendTo(r.id) : { error: r.error }
    })
  /** Makes a verified address the one that counts, at Clerk and here, and lets the old one go. */
  async function use(id: string): Promise<{ error?: unknown; done?: string }> {
    const free = await checkNewEmailAction(id)
    if (!free.success) {
      // Of no use here, so it does not stay behind.
      if (free.code === 'accountEmailTaken') await guard(() => port.removeEmail(id))
      setStep({ kind: 'address' })
      return again(free.code === 'accountEmailTaken' ? 'form_identifier_exists' : 'unknown')
    }
    const old = account.primary
    const { error } = await guard(() => port.makePrimary(id))
    if (error) return { error }
    const saved = await syncEmailAction()
    setStep({ kind: 'closed' })
    setAddress('')
    if (!saved.success) return again('unknown')
    // Whoever still reads the old mailbox could otherwise get in with it.
    const removed = old && !old.fromGoogle ? await guard(() => port.removeEmail(old.id)) : null
    return { done: t(removed && !removed.error ? 'changed' : 'changedKept') }
  }
  const verify = () =>
    task.run(async () => {
      if (step.kind !== 'code') return
      if (code.length !== CODE_LENGTH) return again('code_short')
      const { error } = await port.verifyEmail(step.id, code)
      return error ? { error } : use(step.id)
    })
  const submit = (body: () => void) => (e: FormEvent) => {
    e.preventDefault()
    body()
  }
  const cancel = (
    <button type="button" className="btn btn-quiet" onClick={() => setStep({ kind: 'closed' })}>
      {t('cancel')}
    </button>
  )
  const problem = task.problem

  return (
    <section aria-label={t('title')} className="panel">
      <div className="panel-head">
        <h2 className="panel-title">{t(step.kind === 'code' ? 'codeTitle' : 'title')}</h2>
        {step.kind === 'closed' && (
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setStep({ kind: 'address' })}
          >
            {t('change')}
          </button>
        )}
      </div>
      {step.kind !== 'code' && (
        <p className="account-mail">
          <Icon upright name="mail" />
          {account.primary?.address ?? t('none')}
        </p>
      )}
      {step.kind === 'closed' && (
        <>
          <p className="panel-say mt-2">{tl('email')}</p>
          {task.words}
          {waiting && (
            <Other
              text={t('waiting', { email: waiting.address })}
              busy={task.busy}
              actions={[
                [t('continue'), () => void task.run(() => sendTo(waiting.id))],
                [t('remove'), () => void task.run(() => guard(() => port.removeEmail(waiting.id)))],
              ]}
            />
          )}
          {extra.map((e: EmailAddress) => (
            <Other
              key={e.id}
              text={t(e.fromGoogle ? 'fromGoogle' : 'extra', { email: e.address })}
              busy={task.busy}
              actions={[
                [t('use'), () => void task.run(() => use(e.id))],
                ...(e.fromGoogle
                  ? []
                  : [
                      [
                        t('remove'),
                        () => void task.run(() => guard(() => port.removeEmail(e.id))),
                      ] as Action,
                    ]),
              ]}
            />
          ))}
        </>
      )}
      {step.kind === 'address' && (
        <form noValidate className="account-step" onSubmit={submit(add)}>
          <EmailField
            label={tf('newEmail')}
            hint={t('hint')}
            autoComplete="email"
            problem={problem}
            value={address}
            onChange={setAddress}
            inputRef={field}
          />
          <div className="account-actions">
            <button type="submit" className="btn btn-primary" aria-disabled={task.busy}>
              {t('send')}
            </button>
            {cancel}
          </div>
        </form>
      )}
      {step.kind === 'code' && (
        <form noValidate className="account-step" onSubmit={submit(verify)}>
          <CodeField
            boxes
            label={tf('code')}
            hint={t('sent', { email: target?.address ?? address.trim() })}
            problem={problem}
            value={code}
            onChange={setCode}
            inputRef={field}
          />
          <div className="account-actions">
            <button type="submit" className="btn btn-primary" aria-disabled={task.busy}>
              {t('confirm')}
            </button>
            <Resend
              readyAt={sentAt + RESEND_WAIT_MS}
              busy={task.busy}
              onSend={() => void task.run(() => sendTo(step.id))}
            />
            {cancel}
          </div>
        </form>
      )}
    </section>
  )
}

type Action = [label: string, act: () => void]
function Other({ text, busy, actions }: { text: string; busy: boolean; actions: Action[] }) {
  return (
    <div className="account-other">
      <p>{text}</p>
      <div className="account-actions">
        {actions.map(([label, act]) => (
          <button
            key={label}
            type="button"
            className="btn btn-secondary btn-small"
            aria-disabled={busy}
            onClick={act}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ---- password ---------------------------------------------------------------------------- */

function PasswordPart({
  account,
  port,
  guard,
  forgotHref,
  form,
  setForm,
}: PartProps & Form & { forgotHref: string }) {
  const t = useTranslations('Account.page.password')
  const tf = useTranslations('Account.fields')
  const open = form === 'password'
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const task = useTask()
  const wrong = task.problem === 'passwordWrong'
  const currentField = useRefused(wrong ? task.problem : null, task.seen)
  const nextField = useRefused(wrong ? null : task.problem, task.seen)
  const had = account.hasPassword
  const close = () => {
    setForm(null)
    setCurrent('')
    setNext('')
  }
  useEffect(() => {
    if (open) (currentField.current ?? nextField.current)?.focus()
  }, [open, currentField, nextField])
  const save = (e: FormEvent) => {
    e.preventDefault()
    void task.run(async () => {
      if (had && !current) return again('form_password_incorrect')
      if (next.length < PASSWORD_MIN) return again('form_password_length_too_short')
      const { error } = await guard(() => port.setPassword({ next, ...(had ? { current } : {}) }))
      if (error) return { error }
      close()
      return { done: t(had ? 'changed' : 'added') }
    })
  }
  return (
    <Row
      title={t('title')}
      sign="account-lock"
      state={t(had ? 'has' : 'hasNot')}
      action={
        !open && (
          <button
            type="button"
            className="btn btn-secondary btn-small"
            aria-label={t(had ? 'change' : 'add')}
            onClick={() => setForm('password')}
          >
            {t(had ? 'changeShort' : 'addShort')}
          </button>
        )
      }
    >
      {!open ? (
        task.words
      ) : (
        <form noValidate className="account-step" onSubmit={save}>
          <AccountName email={account.primary?.address ?? ''} />
          {had && (
            <PasswordField
              label={tf('currentPassword')}
              autoComplete="current-password"
              problem={wrong ? task.problem : null}
              value={current}
              onChange={setCurrent}
              inputRef={currentField}
            />
          )}
          <PasswordField
            label={tf('newPassword')}
            hint={t('hint', { min: PASSWORD_MIN })}
            problem={wrong ? null : task.problem}
            value={next}
            onChange={setNext}
            inputRef={nextField}
          />
          <div className="account-actions">
            <button type="submit" className="btn btn-primary" aria-disabled={task.busy}>
              {t('save')}
            </button>
            {had && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void port.signOut(forgotHref)}
              >
                {t('forgot')}
              </button>
            )}
            <button type="button" className="btn btn-quiet" onClick={close}>
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
    </Row>
  )
}

/* ---- Google ------------------------------------------------------------------------------ */

function GooglePart({ account, port, guard, path }: PartProps & { path: string }) {
  const t = useTranslations('Account.page.google')
  const te = useTranslations('Account.errors')
  const task = useTask()
  const { google } = account
  // What the last trip to Google ended with, until something else happens here.
  const failed = !google && account.googleProblem && !task.problem && !task.busy
  return (
    <Row
      title={t('title')}
      sign="account-google"
      state={google ? google.address : t('off')}
      action={
        (!google || account.hasPassword) && (
          <button
            type="button"
            className="btn btn-secondary btn-small"
            aria-label={t(google ? 'disconnect' : 'connect')}
            aria-disabled={task.busy}
            onClick={() =>
              void task.run(async () => {
                const { error } = await guard(() =>
                  google ? port.disconnectGoogle() : port.connectGoogle(path),
                )
                return error ? { error } : google ? { done: t('gone') } : undefined
              })
            }
          >
            {t(google ? 'disconnectShort' : 'connectShort')}
          </button>
        )
      }
    >
      {failed && (
        <p role="alert" className="account-problem">
          {te(accountProblem({ code: account.googleProblem }))}
        </p>
      )}
      {task.words}
      {google && !account.hasPassword && <p className="panel-text">{t('only')}</p>}
    </Row>
  )
}

/** The account page: email, password, Google, devices, and the way to deleting it all. */
export function AccountPanel({
  hooks,
  path,
  signInHref,
  forgotHref,
  notice,
}: {
  hooks: AccountHooks
  /** This page, to come back to. */
  path: string
  signInHref: string
  forgotHref: string
  /** Something to know before anything else on the page. */
  notice?: ReactNode
}) {
  const t = useTranslations('Account.page')
  const tl = useTranslations('Lead.account')
  const deleteId = useId()
  const { account, port } = hooks.useAccount()
  const { guard, dialog } = useProof(port, signInHref)
  const [form, setForm] = useState<Open>(null)
  if (!account)
    return (
      <div className="panels account-page">
        {notice}
        <p role="status" className="panel">
          {t('loading')}
        </p>
      </div>
    )
  const part = { account, port, guard, form, setForm }
  return (
    <>
      <div className="panels account-page">
        {notice}
        <EmailPart {...part} />
        <section className="panel">
          <h2 className="panel-title">{t('signIn')}</h2>
          <p className="panel-say">{tl('signIn')}</p>
          <PasswordPart {...part} forgotHref={forgotHref} />
          <GooglePart {...part} path={path} />
        </section>
        <Suspense
          fallback={
            <section className="panel">
              <h2 className="panel-title">{t('devices.title')}</h2>
              <p className="panel-text">{t('devices.loading')}</p>
            </section>
          }
        >
          <Devices port={port} guard={guard} />
        </Suspense>
        <section aria-labelledby={deleteId} className="panel account-end">
          <div className="panel-head">
            <h2 id={deleteId} className="panel-title">
              {t('delete.title')}
            </h2>
            <Link href="/profile/account/delete" className="btn btn-quiet btn-small">
              {t('delete.open')}
            </Link>
          </div>
          <p className="panel-say">{tl('delete')}</p>
        </section>
      </div>
      {dialog}
    </>
  )
}
