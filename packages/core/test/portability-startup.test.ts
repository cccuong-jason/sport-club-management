import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Checks from '../src/db/portability/checks'

const checks = vi.hoisted(() => ({
  problems: [] as { code: string; detail?: string }[],
  probe: null as { code: string; detail?: string } | null,
  probed: 0,
}))

vi.mock('../src/db/portability/checks', async (importOriginal) => ({
  ...(await importOriginal<typeof Checks>()),
  checkDatabase: async () => ({ ok: checks.problems.length === 0, problems: [...checks.problems] }),
  probeSessionState: async () => {
    checks.probed++
    return checks.probe
  },
}))

const { assertDatabaseReady, DatabaseStartupError, startupCheckEnabled } =
  await import('../src/db/portability/startup')

const run = async () => []

describe('assertDatabaseReady', () => {
  beforeEach(() => {
    checks.problems = []
    checks.probe = null
    checks.probed = 0
  })

  it('returns the report when everything is in place; no probe unless asked', async () => {
    expect(await assertDatabaseReady(run)).toEqual({ ok: true, problems: [] })
    expect(checks.probed).toBe(0)
  })

  it('runs the session probe on the given single connection', async () => {
    await assertDatabaseReady(run, { probe: run })
    expect(checks.probed).toBe(1)
  })

  it('lists every problem, the probe last, by code', async () => {
    checks.problems = [
      { code: 'role_not_granted', detail: 'scm_crawler' },
      { code: 'migrations_behind', detail: '27 of 29' },
    ]
    checks.probe = { code: 'session_state_not_kept', detail: 'read 2' }
    const err = await assertDatabaseReady(run, { probe: run }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DatabaseStartupError)
    expect(err).toMatchObject({
      name: 'DatabaseStartupError',
      code: 'database_check_failed',
      problems: [
        { code: 'role_not_granted', detail: 'scm_crawler' },
        { code: 'migrations_behind', detail: '27 of 29' },
        { code: 'session_state_not_kept', detail: 'read 2' },
      ],
    })
    expect(String(err)).toBe(
      'DatabaseStartupError: database_check_failed: role_not_granted: scm_crawler; migrations_behind: 27 of 29; session_state_not_kept: read 2',
    )
  })

  it('a probe failure alone refuses the start', async () => {
    checks.probe = { code: 'session_state_not_kept', detail: 'read 1' }
    await expect(assertDatabaseReady(run, { probe: run })).rejects.toMatchObject({
      problems: [{ code: 'session_state_not_kept' }],
    })
  })
})

describe('startupCheckEnabled', () => {
  it.each([
    [undefined, true],
    ['', true],
    ['true', true],
    ['1', true],
    ['yes', true],
    ['false', false],
    [' FALSE ', false],
    ['0', false],
  ])('%j -> %s', (v, want) => {
    expect(startupCheckEnabled(v)).toBe(want)
  })
})
