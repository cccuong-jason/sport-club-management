import { readFileSync } from 'node:fs'
import {
  AgentContactLookup,
  AgentController,
  AgentConversationStatus,
  AgentHandoffReason,
  AgentMessagePurpose,
  AgentMode,
  AgentOutboxStatus,
  AgentAuthor,
  AgentPauseReason,
  AgentTranscriptEntry,
  AgentTranscriptKind,
  AgentTransport,
  TRANSPORT_TRANSCRIPT_KINDS,
} from '@scm/contract'
import { describe, expect, test } from 'vitest'
import { OPEN_CONVERSATION } from '../../src/inquiry-agent/domain'

/*
 * The agent's database enums are text + CHECK built from the contract's Zod enums
 * (ADR 0032). A Zod enum changed without a migration leaves the CHECK behind: caught here.
 */
const sql = readFileSync(new URL('../../drizzle/0025_inquiry_agent.sql', import.meta.url), 'utf8')

/** The body of the CHECK named `name` (CREATE TABLE layout or ALTER TABLE ADD CONSTRAINT). */
function checkBody(name: string): string {
  const re = new RegExp(
    `CONSTRAINT "${name}" CHECK \\(([\\s\\S]*?)\\)(?=,\\n\\tCONSTRAINT|\\n\\);|;)`,
    'g',
  )
  const matches = [...sql.matchAll(re)]
  expect(matches.length, name).toBeGreaterThan(0)
  return matches[matches.length - 1]![1]!
}

/** Values of `"column" in ('a', 'b')` inside the CHECK named `name`. */
function checkValues(name: string, column: string): string[] {
  const m = new RegExp(`"${column}" in \\(([^)]*)\\)`).exec(checkBody(name))
  expect(m, `${name}: ${column}`).not.toBeNull()
  return [...m![1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!)
}

describe('enum parity: contract <-> agent CHECKs', () => {
  const cases: [string, string, readonly string[]][] = [
    ['agent_settings_transport_ck', 'transport', AgentTransport.options],
    ['agent_settings_mode_ck', 'mode', AgentMode.options],
    ['agent_settings_pause_ck', 'pause_reason', AgentPauseReason.options],
    ['agent_contacts_transport_ck', 'transport', AgentTransport.options],
    ['agent_contacts_lookup_ck', 'lookup_status', AgentContactLookup.options],
    ['agent_conversations_transport_ck', 'transport', AgentTransport.options],
    ['agent_conversations_status_ck', 'status', AgentConversationStatus.options],
    ['agent_conversations_controller_ck', 'controller', AgentController.options],
    ['agent_conversations_handoff_ck', 'handoff_reason', AgentHandoffReason.options],
    ['agent_conversations_ended_ck', 'status', OPEN_CONVERSATION],
    ['agent_outbox_author_ck', 'author', AgentAuthor.options],
    ['agent_outbox_purpose_ck', 'purpose', AgentMessagePurpose.options],
    ['agent_outbox_status_ck', 'status', AgentOutboxStatus.options],
    ['agent_transcript_transport_ck', 'transport', AgentTransport.options],
    ['agent_transcript_kind_ck', 'kind', AgentTranscriptKind.options],
    ['agent_transcript_author_ck', 'author', AgentTranscriptEntry.shape.author.options],
    ['agent_transcript_scope_ck', 'kind', TRANSPORT_TRANSCRIPT_KINDS],
  ]
  for (const [name, column, values] of cases) {
    test(name, () => expect(checkValues(name, column)).toEqual([...values]))
  }

  test('transport-wide transcript kinds are transcript kinds', () => {
    for (const k of TRANSPORT_TRANSCRIPT_KINDS) expect(AgentTranscriptKind.options).toContain(k)
  })

  test('the inquiry CHECKs are widened for the agent', () => {
    expect(sql).toMatch(/"venue_inquiries_status_ck"[^;]*'cancelled'/)
    expect(sql).toMatch(/"venue_inquiries_template_ck"[^;]*'venue_agent_conversation'/)
  })
})
