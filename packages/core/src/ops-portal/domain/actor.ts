/*
 * Who did something in the ops portal (ADR 0044), as stored in the audit log and on config
 * versions and run requests: `staff:<userId>`, `token:<operatorId>` or `cli:<name>`.
 */

export const STAFF_ROLE_ORDER = ['viewer', 'operator', 'admin'] as const
export type StaffRole = (typeof STAFF_ROLE_ORDER)[number]

export type OpsActor =
  | { kind: 'staff'; userId: string; role: StaffRole }
  | { kind: 'token'; id: string; role: StaffRole }
  | { kind: 'cli'; name: string; role: StaffRole }

const NAME = /^[A-Za-z0-9._@-]{1,100}$/

export class OpsActorError extends Error {
  constructor() {
    super('invalid ops actor')
    this.name = 'OpsActorError'
  }
}

/** The stored form; throws for names the audit log would refuse. */
export function actorName(a: OpsActor): string {
  const id = a.kind === 'staff' ? a.userId : a.kind === 'token' ? a.id : a.name
  if (!NAME.test(id)) throw new OpsActorError()
  return `${a.kind}:${id}`
}

/** Whether `role` is at least `min`. */
export function hasRole(role: StaffRole, min: StaffRole): boolean {
  return STAFF_ROLE_ORDER.indexOf(role) >= STAFF_ROLE_ORDER.indexOf(min)
}

export const isStaffRole = (v: unknown): v is StaffRole =>
  typeof v === 'string' && (STAFF_ROLE_ORDER as readonly string[]).includes(v)
