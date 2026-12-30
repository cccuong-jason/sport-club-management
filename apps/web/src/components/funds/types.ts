export type MemberOption = { userId: string; name: string }

export type FundRecord = {
  id: string
  /** Null for a former member who deleted their account. */
  name: string | null
  amount: number
  status: 'unpaid' | 'paid' | 'waived'
}

export type FundRequest = {
  id: string
  /** Empty when the words were about a former member. */
  title: string
  amount: number
  dueDate: string | null
  records: FundRecord[]
}
