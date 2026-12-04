import type { Database } from '../../db/client'
import {
  withVerificationWriter,
  type VerificationActor,
} from '../../venue-verification/repository/tx'
import { agentClock, loadSettings, pauseTransport, type AgentOptions } from './shared'

/**
 * The worker's listener lost the session (another login took the account, or Zalo kicked
 * it): pause all sending until the owner logs in again and resumes. A pause for another
 * reason is kept as it is (the owner's own pause stays the owner's). Idempotent.
 */
export async function pauseAgentForLostSession(
  db: Database,
  actor: VerificationActor,
  opts: AgentOptions = {},
): Promise<{ paused: boolean }> {
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const s = await loadSettings(tx, true)
    if (s.paused && s.pausedUntil === null) return { paused: false }
    await pauseTransport(tx, actor, 'auth_expired', null, now, 'system')
    return { paused: true }
  })
}
