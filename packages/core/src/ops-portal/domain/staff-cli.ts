import { isStaffRole, type StaffRole } from './actor'

/*
 * Arguments of the staff CLI (ADR 0044), the only way to grant portal roles:
 *   staff grant --email <email> --role viewer|operator|admin [--as <name>]
 *   staff revoke --email <email> [--as <name>]
 *   staff list
 * `--as` names who ran it in the audit log (`cli:<name>`, default `owner`).
 */

export type StaffCommand =
  | { kind: 'grant'; email: string; role: StaffRole; as: string }
  | { kind: 'revoke'; email: string; as: string }
  | { kind: 'list' }

export class StaffCliError extends Error {
  constructor(readonly code: 'usage' | 'invalid_email' | 'invalid_role' | 'invalid_name') {
    super(code)
    this.name = 'StaffCliError'
  }
}

export const STAFF_CLI_USAGE =
  'usage: staff grant --email <email> --role viewer|operator|admin [--as <name>] | staff revoke --email <email> [--as <name>] | staff list'

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/
const NAME = /^[A-Za-z0-9._@-]{1,100}$/

export function parseStaffArgs(argv: readonly string[]): StaffCommand {
  const [command, ...rest] = argv
  const flags = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]!
    const value = rest[i + 1]
    if (
      !flag.startsWith('--') ||
      value === undefined ||
      value.startsWith('--') ||
      flags.has(flag)
    ) {
      throw new StaffCliError('usage')
    }
    flags.set(flag, value)
  }
  const allowed = (names: string[]) => {
    for (const k of flags.keys()) if (!names.includes(k)) throw new StaffCliError('usage')
  }
  const email = () => {
    const e = flags.get('--email')?.trim().toLowerCase()
    if (!e) throw new StaffCliError('usage')
    if (!EMAIL.test(e)) throw new StaffCliError('invalid_email')
    return e
  }
  const as = () => {
    const n = flags.get('--as') ?? 'owner'
    if (!NAME.test(n)) throw new StaffCliError('invalid_name')
    return n
  }
  switch (command) {
    case 'grant': {
      allowed(['--email', '--role', '--as'])
      const role = flags.get('--role')
      if (role === undefined) throw new StaffCliError('usage')
      if (!isStaffRole(role)) throw new StaffCliError('invalid_role')
      return { kind: 'grant', email: email(), role, as: as() }
    }
    case 'revoke':
      allowed(['--email', '--as'])
      return { kind: 'revoke', email: email(), as: as() }
    case 'list':
      allowed([])
      return { kind: 'list' }
    default:
      throw new StaffCliError('usage')
  }
}
