'use client'

import { useEffect, useRef, useState } from 'react'
import { accountProblem, addressProblem, type AccountProblem } from '@/lib/clerk-errors'
import {
  CODE_LENGTH,
  CODE_LIFE_MS,
  CODE_TRIES,
  PASSWORD_MIN,
  RESEND_WAIT_MS,
  codeWay,
  keepAsked,
  openingStep,
  readAsked,
  sameEmail,
  secondWays,
  stepAfter,
  type Asked,
  type ResetStep,
  type SecondWay,
} from '@/lib/reset-steps'
import type { SignInAttempt, SignInHooks } from './ports'

type View = {
  /** Null until Clerk is loaded: only then is it known whether somebody is in the middle of this. */
  step: ResetStep | 'leaving' | null
  asked: Asked | null
  problem: AccountProblem | null
  /** Counts refusals, so the same problem twice is told twice. */
  seen: number
  busy: boolean
  second: { way: SecondWay; sentAt: number } | null
}

const START: View = { step: null, asked: null, problem: null, seen: 0, busy: false, second: null }

/**
 * A forgotten password over Clerk's sign-in attempt. The browser talks to Clerk itself: no code and no
 * password passes our server. Whether the address has an account is never shown: without one, no code was sent, and
 * every code is wrong in the same words and after the same number of tries.
 */
export function useReset({
  hooks,
  goOn,
  signedIn,
  unfinished,
}: {
  hooks: SignInHooks
  /** Leaves for the page the person came for. */
  goOn: (decorate?: (url: string) => string) => void
  /** Somebody is signed in already: nothing to reset here. */
  signedIn: () => void
  /** Clerk still wants something of this person that only its own form asks for. */
  unfinished: (decorate?: (url: string) => string) => void
}) {
  const { signIn } = hooks.useSignIn()
  const { isLoaded, isSignedIn } = hooks.useAuth()
  // The attempt can be replaced while a handler waits for an answer.
  const attempt = useRef<SignInAttempt>(signIn)
  attempt.current = signIn
  const [view, setView] = useState<View>(START)
  const set = (patch: Partial<View>) => setView((v) => ({ ...v, ...patch }))
  const refuse = (problem: AccountProblem, patch: Partial<View> = {}) =>
    setView((v) => ({ ...v, busy: false, problem, seen: v.seen + 1, ...patch }))
  const running = useRef(false)

  const opened = useRef(false)
  useEffect(() => {
    if (!isLoaded || opened.current) return
    opened.current = true
    if (isSignedIn) {
      set({ step: 'leaving' })
      signedIn()
      return
    }
    const asked = readAsked()
    const step = openingStep(attempt.current, asked)
    set({ asked, step, second: step === 'second' ? firstSecond(0) : null })
    // Once, when Clerk is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, isSignedIn])

  /** One thing at a time, however often a button is pressed. */
  async function run(body: () => Promise<void>) {
    if (running.current) return
    running.current = true
    set({ busy: true, problem: null })
    try {
      await body()
    } catch (e) {
      refuse(accountProblem(e))
    } finally {
      running.current = false
    }
  }

  function firstSecond(sentAt: number) {
    const way = secondWays(attempt.current.supportedSecondFactors)[0]
    return way ? { way, sentAt } : null
  }

  function remember(asked: Asked | null) {
    keepAsked(asked)
    return asked
  }

  /** Goes on after Clerk accepted a code or a password. */
  async function advance() {
    const step = stepAfter(attempt.current)
    if (step === null) return finish()
    if (step !== 'second') {
      if (step === 'elsewhere') remember(null)
      set({ step, busy: false, problem: null })
      return
    }
    const second = firstSecond(0)!
    const error = await sendSecond(second.way)
    set({
      step,
      busy: false,
      second: { ...second, sentAt: error ? 0 : Date.now() },
      problem: error ? accountProblem(error) : null,
    })
  }

  async function finish() {
    const { error } = await attempt.current.finalize({
      navigate: ({ session, decorateUrl }) => {
        remember(null)
        set({ step: 'leaving' })
        if (session.currentTask) unfinished(decorateUrl)
        else goOn(decorateUrl)
      },
    })
    if (error) {
      // The password is saved; only the signing in did not work.
      remember(null)
      set({ step: 'elsewhere', busy: false })
    }
  }

  async function sendSecond(way: SecondWay): Promise<unknown> {
    const { mfa } = attempt.current
    if (way === 'email_code') return (await mfa.sendEmailCode()).error
    if (way === 'phone_code') return (await mfa.sendPhoneCode()).error
    return null
  }

  const send = (raw: string) =>
    run(async () => {
      const email = raw.trim()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refuse('emailInvalid')
      const { error } = await attempt.current.create({ identifier: email })
      if (error) {
        const problem = addressProblem(error)
        // "No such account" and its like are not told: the next screen is the same.
        if (problem) return refuse(problem)
      } else {
        const way = codeWay(attempt.current.supportedFirstFactors)
        const steps =
          way === 'reset'
            ? attempt.current.resetPasswordEmailCode
            : way === 'sign-in'
              ? attempt.current.emailCode
              : null
        const sent = steps ? (await steps.sendCode()).error : null
        const problem = sent ? addressProblem(sent) : null
        if (problem) return refuse(problem)
      }
      const asked = remember({ email, sentAt: Date.now(), tries: 0 })
      set({ step: 'code', asked, busy: false, problem: null })
    })

  const verify = (code: string) =>
    run(async () => {
      const { asked } = view
      if (!asked) return refuse('startAgain', { step: 'email' })
      if (code.length !== CODE_LENGTH) return refuse('codeShort')
      if (asked.tries >= CODE_TRIES) return refuse('codeSpent')
      const wrong = () => {
        const next = remember({ ...asked, tries: asked.tries + 1 })
        refuse(next!.tries >= CODE_TRIES ? 'codeSpent' : 'codeWrong', { asked: next })
      }
      if (Date.now() - asked.sentAt > CODE_LIFE_MS) return refuse('codeExpired')
      const now = attempt.current
      const strategy = now.firstFactorVerification.strategy
      // No attempt for this address at Clerk: there is no account, or no code could be sent.
      const steps = !sameEmail(now.identifier, asked.email)
        ? null
        : strategy === 'reset_password_email_code'
          ? now.resetPasswordEmailCode
          : strategy === 'email_code'
            ? now.emailCode
            : null
      if (!steps) return wrong()
      const { error } = await steps.verifyCode({ code })
      if (!error) return advance()
      const problem = accountProblem(error)
      if (problem === 'codeWrong') return wrong()
      if (problem === 'codeSpent')
        return refuse(problem, { asked: remember({ ...asked, tries: CODE_TRIES }) })
      if (problem === 'startAgain') return refuse(problem, { step: 'email', asked: remember(null) })
      refuse(problem)
    })

  const save = (password: string) =>
    run(async () => {
      if (password.length < PASSWORD_MIN) return refuse('passwordShort')
      const { error } = await attempt.current.resetPasswordEmailCode.submitPassword({
        password,
        signOutOfOtherSessions: true,
      })
      if (!error) return advance()
      const problem = accountProblem(error)
      if (problem === 'startAgain') return refuse(problem, { step: 'email', asked: remember(null) })
      refuse(problem)
    })

  const verifySecond = (code: string) =>
    run(async () => {
      const way = view.second?.way
      if (!way) return refuse('startAgain', { step: 'email' })
      if (code.length < CODE_LENGTH) return refuse('codeShort')
      const { mfa } = attempt.current
      const { error } = await (way === 'totp'
        ? mfa.verifyTOTP({ code })
        : way === 'phone_code'
          ? mfa.verifyPhoneCode({ code })
          : way === 'email_code'
            ? mfa.verifyEmailCode({ code })
            : mfa.verifyBackupCode({ code }))
      if (!error) return advance()
      const problem = accountProblem(error)
      if (problem === 'startAgain') return refuse(problem, { step: 'email', asked: remember(null) })
      refuse(problem)
    })

  /** Sends the second code again, or changes to another way of the second check. */
  const changeWay = (way: SecondWay) =>
    run(async () => {
      const error = await sendSecond(way)
      if (error) return refuse(accountProblem(error), { second: { way, sentAt: 0 } })
      set({ second: { way, sentAt: Date.now() }, busy: false })
    })

  return {
    ...view,
    /** What was typed in Clerk's form already, if anything. */
    known: signIn.identifier ?? '',
    otherWays: secondWays(signIn.supportedSecondFactors).filter((w) => w !== view.second?.way),
    resendAt: (view.asked?.sentAt ?? 0) + RESEND_WAIT_MS,
    secondResendAt: (view.second?.sentAt ?? 0) + RESEND_WAIT_MS,
    send,
    verify,
    save,
    verifySecond,
    changeWay,
    another: () => set({ step: 'email', asked: remember(null), problem: null }),
  }
}
