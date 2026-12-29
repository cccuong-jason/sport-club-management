'use client'

import '@/styles/account.css'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { checkNewEmailAction, syncEmailAction } from '@/app/[locale]/(main)/profile/account/actions'
import { Link } from '@/i18n/routing'
import { accountProblem, PROOF_CLOSED, type AccountProblem } from '@/lib/clerk-errors'
import { formatDateTime } from '@/lib/format'
import { CODE_LENGTH, PASSWORD_MIN, RESEND_WAIT_MS } from '@/lib/reset-steps'
import { AccountName, CodeField, EmailField, PasswordField, Resend, useRefused } from './fields'
import type { Account, AccountHooks, AccountPort, Device, EmailAddress } from './ports'
import { useProof } from './use-proof'

type Guard = ReturnType<typeof useProof>['guard']
type PartProps = { account: Account; port: AccountPort; guard: Guard }

/** One thing at a time, with the last problem and the last good news of its section. */
function useTask() {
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

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="account-part">
      <h2 id={id} className="section-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

const again = (code: string) => ({ error: { code } })

/* ---- email ------------------------------------------------------------------------------- */

function EmailPart({ account, port, guard }: PartProps) {
  const t = useTranslations('Account.page.email')
  const tf = useTranslations('Account.fields')
  const waiting = account.others.find((e) => !e.verified) ?? null
  const extra = account.others.filter((e) => e.verified)
  // Asked for in this visit; an address left waiting by an earlier one is offered below.
  const [step, setStep] = useState<{ kind: 'closed' | 'address' } | { kind: 'code'; id: string }>({
    kind: 'closed',
  })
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
    <button type="button" className="btn btn-secondary" onClick={() => setStep({ kind: 'closed' })}>
      {t('cancel')}
    </button>
  )
  const problem = task.problem

  return (
    <Part title={t('title')}>
      <p className="account-value">{account.primary?.address ?? t('none')}</p>
      {step.kind === 'closed' && (
        <>
          {task.words}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setStep({ kind: 'address' })}
          >
            {t('change')}
          </button>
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
    </Part>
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
            className="btn btn-secondary"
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

function PasswordPart({ account, port, guard, forgotHref }: PartProps & { forgotHref: string }) {
  const t = useTranslations('Account.page.password')
  const tf = useTranslations('Account.fields')
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const task = useTask()
  const wrong = task.problem === 'passwordWrong'
  const currentField = useRefused(wrong ? task.problem : null, task.seen)
  const nextField = useRefused(wrong ? null : task.problem, task.seen)
  const had = account.hasPassword
  const close = () => {
    setOpen(false)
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
    <Part title={t('title')}>
      {!open ? (
        <>
          <p className="account-lead">{t(had ? 'has' : 'hasNot')}</p>
          {task.words}
          <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
            {t(had ? 'change' : 'add')}
          </button>
        </>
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
            <button type="button" className="btn btn-secondary" onClick={close}>
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
    </Part>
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
    <Part title={t('title')}>
      {google ? (
        <p className="account-value">{google.address}</p>
      ) : (
        <p className="account-lead">{t('off')}</p>
      )}
      {failed && (
        <p role="alert" className="account-problem">
          {te(accountProblem({ code: account.googleProblem }))}
        </p>
      )}
      {task.words}
      {google && !account.hasPassword ? (
        <p className="account-lead">{t('only')}</p>
      ) : (
        <button
          type="button"
          className="btn btn-secondary"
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
          {t(google ? 'disconnect' : 'connect')}
        </button>
      )}
    </Part>
  )
}

/* ---- devices ----------------------------------------------------------------------------- */

function DevicesPart({ port, guard }: PartProps) {
  const t = useTranslations('Account.page.devices')
  const locale = useLocale()
  // Clerk answers this list from memory, so what was signed out is taken off here.
  const [list, setList] = useState<Device[] | null>(null)
  const task = useTask()
  const load = () =>
    task.run(async () => {
      const { error, devices } = await port.devices()
      if (devices) setList([...devices].sort((a, b) => Number(b.current) - Number(a.current)))
      return { error }
    })
  useEffect(() => {
    void load()
    // Once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const end = (ids: string[], done: string) =>
    task.run(async () => {
      for (const id of ids) {
        const { error } = await guard(() => port.endDevice(id))
        if (error) return { error }
        setList((l) => l!.filter((d) => d.id !== id))
      }
      return { done }
    })
  const others = (list ?? []).filter((d) => !d.current)
  const nameOf = (d: Device) =>
    [d.browser, d.system].filter(Boolean).join(', ') || t(d.mobile ? 'phone' : 'computer')
  return (
    <Part title={t('title')}>
      {list === null ? (
        !task.problem && <p className="account-lead">{t('loading')}</p>
      ) : (
        <ul className="account-devices">
          {list.map((d) => (
            <li key={d.id}>
              <div>
                <p className="font-semibold">{nameOf(d)}</p>
                <p className="account-hint">
                  {[
                    d.current
                      ? t('this')
                      : t('seen', {
                          when: formatDateTime(d.seenAt, locale),
                        }),
                    d.place,
                  ]
                    .filter(Boolean)
                    .join('. ')}
                </p>
              </div>
              {!d.current && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-disabled={task.busy}
                  aria-label={t('endOne', { device: nameOf(d) })}
                  onClick={() => void end([d.id], t('ended'))}
                >
                  {t('end')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {task.words}
      {list === null && task.problem && (
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          {t('retry')}
        </button>
      )}
      {others.length > 1 && (
        <button
          type="button"
          className="btn btn-secondary"
          aria-disabled={task.busy}
          onClick={() =>
            void end(
              others.map((d) => d.id),
              t('endedAll'),
            )
          }
        >
          {t('endAll')}
        </button>
      )}
    </Part>
  )
}

/** The account page: email, password, Google, devices, and the way to deleting it all. */
export function AccountPanel({
  hooks,
  path,
  signInHref,
  forgotHref,
}: {
  hooks: AccountHooks
  /** This page, to come back to. */
  path: string
  signInHref: string
  forgotHref: string
}) {
  const t = useTranslations('Account.page')
  const { account, port } = hooks.useAccount()
  const { guard, dialog } = useProof(port, signInHref)
  if (!account)
    return (
      <p role="status" className="account-lead">
        {t('loading')}
      </p>
    )
  const part = { account, port, guard }
  return (
    <div className="account-page">
      <EmailPart {...part} />
      <PasswordPart {...part} forgotHref={forgotHref} />
      <GooglePart {...part} path={path} />
      <DevicesPart {...part} />
      <Part title={t('delete.title')}>
        <p className="account-lead">{t('delete.body')}</p>
        <Link href="/profile/account/delete" className="btn btn-secondary">
          {t('delete.open')}
        </Link>
      </Part>
      {dialog}
    </div>
  )
}
