import { endPush } from '@/components/notifications/end-push'
import type { Account, AccountPort, Device, EmailAddress, Proof, ProofWay } from '../ports'
import { clerkRefusal, FAKE_CODE, FAKE_OLD_CODE } from './fake-sign-in'

/*
 * A stand-in for the signed-in person at Clerk, for tests only: Clerk's error codes, its demand for a fresh
 * proof, and the state kept over a reload. `tell` passes on to the test server what Clerk would know.
 */

export const FAKE_PASSWORD = 'old password 1'
export type FakeState = Account & { fresh: boolean; devices: Device[]; ways: ProofWay[] }
const KEY = 'fake-clerk-account'
const ok = { error: null }

export const fakeState = (email: string): FakeState => ({
  primary: { id: 'em_1', address: email, verified: true, fromGoogle: false },
  others: [],
  hasPassword: true,
  google: null,
  googleProblem: null,
  fresh: false,
  ways: ['password', 'email_code'],
  devices: [
    ['s_1', true, 'Chrome', 'Android', true, 'Da Nang, VN'],
    ['s_2', false, 'Safari', 'iPhone', true, 'Hanoi, VN'],
    ['s_3', false, 'Firefox', 'Windows', false, null],
  ].map(([id, current, browser, system, mobile, place]) => ({
    id,
    current,
    browser,
    system,
    mobile,
    place,
    seenAt: new Date('2026-12-29T03:00:00Z'),
  })) as Device[],
})

export class FakeAccount implements AccountPort {
  private state: FakeState
  private listeners = new Set<() => void>()
  /** What was asked of Clerk, for the unit tests. */
  readonly calls: string[] = []

  constructor(
    start: FakeState,
    private readonly tell: (values: Record<string, string>) => Promise<void>,
    private readonly go: (path: string) => void,
  ) {
    let kept: FakeState | null = null
    try {
      kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null', (k, v) =>
        k === 'seenAt' ? new Date(v as string) : v,
      )
    } catch {
      // Starts anew.
    }
    this.state = kept ?? start
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  snapshot = () => this.state

  private set(patch: Partial<FakeState>) {
    this.state = { ...this.state, ...patch }
    sessionStorage.setItem(KEY, JSON.stringify(this.state))
    this.listeners.forEach((l) => l())
    return ok
  }
  private stale(call: string) {
    this.calls.push(call)
    return this.state.fresh ? null : { error: clerkRefusal('session_reverification_required', 403) }
  }
  private code(code: string) {
    if (code === FAKE_OLD_CODE) return { error: clerkRefusal('verification_expired') }
    return code === FAKE_CODE ? null : { error: clerkRefusal('form_code_incorrect') }
  }
  private change(id: string, patch: Partial<EmailAddress>) {
    return this.set({
      others: this.state.others.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    })
  }

  addEmail = async (address: string) => {
    const stale = this.stale('add email')
    if (stale) return stale
    if (address === 'taken@e2e.test') return { error: clerkRefusal('form_identifier_exists') }
    const id = `em_${this.state.others.length + 2}`
    this.set({
      others: [...this.state.others, { id, address, verified: false, fromGoogle: false }],
    })
    return { error: null, id }
  }
  sendEmailCode = async (id: string) => {
    this.calls.push(`send ${id}`)
    return ok
  }
  verifyEmail = async (id: string, code: string) => {
    this.calls.push(`verify ${id}`)
    const wrong = this.code(code)
    if (wrong) return wrong
    await this.tell({ new_email: this.state.others.find((e) => e.id === id)!.address })
    return this.change(id, { verified: true })
  }
  makePrimary = async (id: string) => {
    const stale = this.stale(`primary ${id}`)
    if (stale) return stale
    const next = this.state.others.find((e) => e.id === id)!
    await this.tell({ email: next.address })
    const old = this.state.primary
    return this.set({
      primary: next,
      others: [...this.state.others.filter((e) => e.id !== id), ...(old ? [old] : [])],
    })
  }
  removeEmail = async (id: string) => {
    const stale = this.stale(`remove ${id}`)
    return stale ?? this.set({ others: this.state.others.filter((e) => e.id !== id) })
  }
  setPassword = async ({ current, next }: { current?: string; next: string }) => {
    const stale = this.stale('password')
    if (stale) return stale
    if (this.state.hasPassword && current !== FAKE_PASSWORD)
      return { error: clerkRefusal('form_password_incorrect') }
    if (next === 'password1') return { error: clerkRefusal('form_password_pwned') }
    return this.set({
      hasPassword: true,
      devices: this.state.devices.filter((d) => d.current),
    })
  }
  connectGoogle = async (path: string) => {
    const stale = this.stale('connect')
    if (stale) return stale
    this.set({ google: { id: 'ea_1', address: 'player@google.test' }, googleProblem: null })
    this.go(path)
    return ok
  }
  disconnectGoogle = async () => this.stale('disconnect') ?? this.set({ google: null })
  devices = async () => ({ error: null, devices: this.state.devices })
  endDevice = async (id: string) =>
    this.stale(`end ${id}`) ?? this.set({ devices: this.state.devices.filter((d) => d.id !== id) })

  proof = {
    start: async () => ({
      error: null,
      proof: { done: false, second: false, ways: this.state.ways } as Proof,
    }),
    send: async (way: ProofWay) => {
      this.calls.push(`proof send ${way}`)
      return ok
    },
    give: async (way: ProofWay, value: string) => {
      this.calls.push(`proof ${way}`)
      const wrong =
        way === 'password'
          ? value === FAKE_PASSWORD
            ? null
            : { error: clerkRefusal('form_password_incorrect') }
          : this.code(value)
      if (wrong) return wrong
      await this.tell({ verified: 'yes' })
      this.set({ fresh: true })
      return { error: null, proof: { done: true, second: false, ways: [] } as Proof }
    },
  }
  signOut = async (path: string) => {
    await endPush()
    this.calls.push('sign out')
    await this.tell({ sign_out: '1' })
    sessionStorage.removeItem(KEY)
    this.go(path)
  }
}
