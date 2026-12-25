import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanUp, dropDatabase } from './helpers/drop-database'

const failure = (code: string) => Object.assign(new Error(`failed with ${code}`), { code })
const noWait = () => Promise.resolve()

describe('dropDatabase', () => {
  test('tries again while the server refuses to end a process', async () => {
    const run = vi
      .fn<(statement: string) => Promise<void>>()
      .mockRejectedValueOnce(failure('42501'))
      .mockRejectedValueOnce(failure('42501'))
      .mockResolvedValue()
    await dropDatabase(run, 'scm_t_1', noWait)
    expect(run.mock.calls).toEqual(Array(3).fill(['drop database if exists scm_t_1 with (force)']))
  })

  test('gives up in the end, with the server’s error', async () => {
    const run = vi.fn(() => Promise.reject(failure('42501')))
    const wait = vi.fn((_ms: number) => Promise.resolve())
    await expect(dropDatabase(run, 'scm_t_1', wait)).rejects.toMatchObject({ code: '42501' })
    expect(run).toHaveBeenCalledTimes(20)
    // Inside the hook timeout (60 s) with room to spare.
    expect(wait.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBeLessThan(15_000)
  })

  test('does not try again after any other error', async () => {
    const run = vi.fn(() => Promise.reject(failure('55006')))
    await expect(dropDatabase(run, 'scm_t_1', noWait)).rejects.toMatchObject({ code: '55006' })
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('cleanUp', () => {
  afterEach(() => vi.unstubAllEnvs())

  test('reports a failure, and the failing test’s own error stays', async () => {
    vi.stubEnv('GITHUB_ACTIONS', '')
    const report = vi.fn()
    const failingTest = async () => {
      try {
        throw new Error('the assertion')
      } finally {
        await cleanUp('drop scm_t_1', () => Promise.reject(failure('42501')), report)
      }
    }
    await expect(failingTest()).rejects.toThrow('the assertion')
    expect(report.mock.calls).toEqual([
      ['Test cleanup failed (drop scm_t_1): Error: failed with 42501'],
    ])
  })

  test('is a warning on the run in GitHub Actions', async () => {
    vi.stubEnv('GITHUB_ACTIONS', 'true')
    const report = vi.fn()
    await cleanUp('drop scm_t_1', () => Promise.reject(failure('42501')), report)
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/^::warning title=Test cleanup::/))
  })

  test('says nothing when it worked', async () => {
    const report = vi.fn()
    await cleanUp('drop scm_t_1', () => Promise.resolve(), report)
    expect(report).not.toHaveBeenCalled()
  })
})
