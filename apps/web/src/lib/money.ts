const vnd = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
})

/** 150000 -> "150.000 ₫" in every locale. Money is integer VND everywhere. */
export function formatVnd(amount: number): string {
  return vnd.format(amount)
}
