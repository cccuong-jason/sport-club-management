export type TeamMember = {
  userId: string
  name: string
  /** Free text the club keeps; shown only without `ownPosition`. */
  position: string | null
  /** The position the member gave for the club's sport themselves, in words. */
  ownPosition: string | null
  photoUrl: string | null
  role: 'admin' | 'member'
  status: 'active' | 'inactive' | 'pending_approval' | 'leaving'
  /**
   * The answer for the team's next match. For anyone but the viewer it is only ever `going`; null
   * when there is nothing to say.
   */
  attendance: 'going' | 'absent' | 'pending' | null
}
