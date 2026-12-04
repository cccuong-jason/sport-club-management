/**
 * A venue the agent talked to is not contacted again before the verification cooldown
 * (ADR 0028 `inquiry.cooldownDays`), however the conversation ended (ADR 0032).
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { closeAgentConversation, startAgentConversations } from '../../src/inquiry-agent'
import { DEFAULT_VENUE_VERIFICATION_CONFIG, planInquiryTasks } from '../../src/venue-verification'
import { DAY, NOW, RELAXED, at, createHarness, owner, service, type Harness } from './harness'

let h: Harness
beforeAll(async () => {
  h = await createHarness()
})
afterAll(async () => {
  await h?.close()
})
beforeEach(async () => {
  await h.reset()
})

const COOLDOWN = DEFAULT_VENUE_VERIFICATION_CONFIG.inquiry.cooldownDays * DAY
const openTasks = (venueId: string) =>
  h.count('verification_tasks', `venue_id = '${venueId}' and status in ('open', 'claimed')`)

describe('re-contact cooldown', () => {
  test('a closed conversation: the planner skips the venue until the cooldown has passed', async () => {
    const v = await h.seedVenue()
    await h.addTask(v.id)
    expect(
      await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED }),
    ).toMatchObject({
      started: 1,
    })
    const c = await h.conversation(v)
    await closeAgentConversation(h.t.db, owner, c.id, { now: NOW })
    expect((await h.task(v.id)).status).not.toBe('open')
    expect(await openTasks(v.id)).toBe(0)

    await planInquiryTasks(h.t.db, service, { now: at(DAY) })
    expect(await openTasks(v.id)).toBe(0)
    await planInquiryTasks(h.t.db, service, { now: at(COOLDOWN - 1) })
    expect(await openTasks(v.id)).toBe(0)
    await planInquiryTasks(h.t.db, service, { now: at(COOLDOWN) })
    expect(await openTasks(v.id)).toBe(1)
  })

  test('a task of another origin inside the cooldown is not started; after it, it is', async () => {
    const v = await h.seedVenue()
    await h.addTask(v.id)
    await startAgentConversations(h.t.db, service, { now: NOW, config: RELAXED })
    await closeAgentConversation(h.t.db, owner, (await h.conversation(v)).id, { now: NOW })
    // An operator queues the venue again by hand the next day.
    await h.addTask(v.id)
    expect(
      await startAgentConversations(h.t.db, service, { now: at(DAY), config: RELAXED }),
    ).toMatchObject({ started: 0 })
    expect(await h.count('agent_conversations', `venue_id = '${v.id}'`)).toBe(1)
    expect(
      await startAgentConversations(h.t.db, service, { now: at(COOLDOWN + DAY), config: RELAXED }),
    ).toMatchObject({ started: 1 })
    const r = await h.row<{ n: number }>(
      sql`select count(*)::int as n from agent_conversations where venue_id = ${v.id}`,
    )
    expect(r.n).toBe(2)
  })
})
