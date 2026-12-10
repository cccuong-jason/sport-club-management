/*
 * Vietnamese phone numbers to E.164 (+84...).
 *
 * National significant numbers (after the trunk 0 or +84):
 * - mobile: 9 digits, starting 3, 5, 7, 8 or 9 (e.g. 0912 345 678 -> +84912345678)
 * - landline: 10 digits, starting 2 (area code 2x / 2xx, e.g. 028 3823 4567)
 * 11-digit mobiles from before the 2018 renumbering (01xx...) are mapped to
 * their current prefix. Service numbers (1800, 1900) have no E.164 form here.
 */

/** Old 01xx mobile prefixes and their replacements since 2018. */
const RENUMBERED: Record<string, string> = {
  '120': '70',
  '121': '79',
  '122': '77',
  '123': '83',
  '124': '84',
  '125': '85',
  '126': '76',
  '127': '81',
  '128': '78',
  '129': '82',
  '162': '32',
  '163': '33',
  '164': '34',
  '165': '35',
  '166': '36',
  '167': '37',
  '168': '38',
  '169': '39',
  '186': '56',
  '188': '58',
  '199': '59',
}

/** Normalises one Vietnamese phone number to E.164, or null when it is not one. */
export function normalizeVnPhone(raw: string): string | null {
  const trimmed = raw.trim()
  const plus = trimmed.startsWith('+') || trimmed.startsWith('00')
  let digits = trimmed.replace(/\D/g, '')
  if (plus && digits.startsWith('00')) digits = digits.slice(2)

  let national: string
  if (digits.startsWith('84') && (plus || digits.length >= 11)) {
    national = digits.slice(2)
    if (national.startsWith('0')) national = national.slice(1) // "+84 0912..." typo
  } else if (plus) {
    return null // another country
  } else if (digits.startsWith('0')) {
    national = digits.slice(1)
  } else if (/^[35789]\d{8}$/.test(digits) || /^2\d{9}$/.test(digits)) {
    national = digits // trunk 0 dropped, as in spreadsheets
  } else {
    return null
  }

  if (national.length === 10 && national.startsWith('1')) {
    const mapped = RENUMBERED[national.slice(0, 3)]
    if (!mapped) return null // 1800 / 1900 service numbers and unknown prefixes
    national = mapped + national.slice(3)
  }

  if (/^[35789]\d{8}$/.test(national) || /^2\d{9}$/.test(national)) return `+84${national}`
  return null
}

/**
 * Finds phone numbers in free text (a page, a post, a price board) and
 * returns them normalised, unique, in order of appearance.
 */
export function findVnPhones(text: string): string[] {
  const found = new Set<string>()
  // Digit groups with optional separators: 0912 345 678, 0912.345.678, (028) 3823-4567, +84 912 345 678.
  // Separators never cross a line break: a number at the end of a line must not swallow the
  // digits that start the next line (an address number, a price).
  const re = /(?:\+?84[ \t.-]?|\(?0)\d{1,3}\)?(?:[ \t.-]?\d){6,9}/g
  for (const m of text.matchAll(re)) {
    const n = normalizeVnPhone(m[0])
    if (n) found.add(n)
  }
  return [...found]
}

/** E.164 Vietnamese mobile (+84 then 9 digits starting 3, 5, 7, 8 or 9): the only numbers SMS reaches. */
const VN_MOBILE_E164 = /^\+84[35789]\d{8}$/

export function isVnMobileE164(e164: string): boolean {
  return VN_MOBILE_E164.test(e164)
}

/**
 * A number that can receive SMS, in E.164, or null: normalises any accepted spelling
 * (0912 345 678, +84 912..., old 01xx prefixes) and refuses landlines and service numbers.
 */
export function vnMobileOrNull(raw: string | null | undefined): string | null {
  if (!raw) return null
  const e164 = normalizeVnPhone(raw)
  return e164 && isVnMobileE164(e164) ? e164 : null
}

/**
 * Mobile networks of Vietnam by their original prefix (after the 2018 renumbering;
 * source: Wikipedia, "Telephone numbers in Vietnam"). Numbers can be ported between
 * networks since 2019, so the prefix names the network that issued the number, not
 * necessarily the one it is on today. A prefix outside this table is not assigned to any
 * mobile network (e.g. 095, the closed S-Fone).
 */
export const VN_MOBILE_NETWORKS = {
  viettel: ['32', '33', '34', '35', '36', '37', '38', '39', '86', '96', '97', '98'],
  vinaphone: ['81', '82', '83', '84', '85', '88', '91', '94'],
  mobifone: ['70', '76', '77', '78', '79', '89', '90', '93'],
  vietnamobile: ['52', '56', '58', '92'],
  gmobile: ['59', '99'],
  itelecom: ['87'],
  wintel: ['55'],
} as const satisfies Record<string, readonly string[]>

export type VnMobileNetwork = keyof typeof VN_MOBILE_NETWORKS

const NETWORK_BY_PREFIX: ReadonlyMap<string, VnMobileNetwork> = new Map(
  (Object.entries(VN_MOBILE_NETWORKS) as Array<[VnMobileNetwork, readonly string[]]>).flatMap(
    ([network, prefixes]) => prefixes.map((p) => [p, network] as const),
  ),
)

/** The network that issued an E.164 Vietnamese mobile number, or null when no network has its prefix. */
export function vnMobileNetwork(e164: string): VnMobileNetwork | null {
  if (!isVnMobileE164(e164)) return null
  return NETWORK_BY_PREFIX.get(e164.slice(3, 5)) ?? null
}

/**
 * A number a verification SMS can reach, in E.164: any accepted spelling of a Vietnamese
 * mobile whose prefix belongs to a mobile network. Null otherwise.
 */
export function vnReachableMobileOrNull(raw: string | null | undefined): string | null {
  const e164 = vnMobileOrNull(raw)
  return e164 && vnMobileNetwork(e164) ? e164 : null
}
