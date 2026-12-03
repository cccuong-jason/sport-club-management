export type TeamMember = {
  userId: string
  name: string
  position: string | null
  photoUrl: string | null
  role: 'admin' | 'member'
  status: 'active' | 'inactive' | 'pending_approval' | 'leaving'
}
