export type MemberOption = { userId: string; name: string }

export type FundRecord = {
  id: string
  userId: string
  name: string
  amount: number
  status: 'unpaid' | 'paid' | 'waived'
}

export type FundRequest = {
  id: string
  title: string
  amount: number
  dueDate: string | null
  records: FundRecord[]
}
