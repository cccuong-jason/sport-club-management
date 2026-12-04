import { readFileSync, statSync } from 'node:fs'
import { z } from 'zod'

/*
 * Session credentials of the owner's personal Zalo account (ADR 0032): the imei, the
 * cookie jar and the user agent of the logged-in web session. They come from a secret
 * file (ZALO_PERSONAL_CREDENTIALS_FILE, written by `pnpm --filter @scm/worker zalo:login`,
 * mode 0600) or from three env variables. Values are never logged, never put in an error
 * message and never sent anywhere but Zalo.
 */

export const ZaloCredentials = z.object({
  imei: z.string().min(8),
  cookie: z.union([
    z.array(z.record(z.string(), z.unknown())).min(1),
    z.object({ url: z.string(), cookies: z.array(z.record(z.string(), z.unknown())).min(1) }),
  ]),
  userAgent: z.string().min(10),
})
export type ZaloCredentials = z.infer<typeof ZaloCredentials>

export class ZaloCredentialsError extends Error {
  constructor(readonly code: 'zalo_credentials_invalid' | 'zalo_credentials_file_permissions') {
    super(code)
    this.name = 'ZaloCredentialsError'
  }
}

export type ZaloCredentialsEnv = {
  ZALO_PERSONAL_CREDENTIALS_FILE?: string
  ZALO_PERSONAL_IMEI?: string
  ZALO_PERSONAL_COOKIE?: string
  ZALO_PERSONAL_USER_AGENT?: string
}

export type CredentialsFs = {
  read(path: string): string
  /** File mode bits (st_mode). */
  mode(path: string): number
}

const realFs: CredentialsFs = {
  read: (p) => readFileSync(p, 'utf8'),
  mode: (p) => statSync(p).mode,
}

function parse(raw: unknown): ZaloCredentials {
  const r = ZaloCredentials.safeParse(raw)
  if (!r.success) throw new ZaloCredentialsError('zalo_credentials_invalid')
  return r.data
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new ZaloCredentialsError('zalo_credentials_invalid')
  }
}

/** Whether any credential source is configured (for describeConfig; no values). */
export function hasZaloCredentials(env: ZaloCredentialsEnv): boolean {
  return Boolean(
    env.ZALO_PERSONAL_CREDENTIALS_FILE ||
    (env.ZALO_PERSONAL_IMEI && env.ZALO_PERSONAL_COOKIE && env.ZALO_PERSONAL_USER_AGENT),
  )
}

/**
 * The credentials, or null when none are configured. A file readable by group or others
 * is refused: it holds a live session of a personal account.
 */
export function loadZaloCredentials(
  env: ZaloCredentialsEnv,
  fs: CredentialsFs = realFs,
): ZaloCredentials | null {
  const file = env.ZALO_PERSONAL_CREDENTIALS_FILE
  if (file) {
    let mode: number
    let text: string
    try {
      mode = fs.mode(file)
      text = fs.read(file)
    } catch {
      throw new ZaloCredentialsError('zalo_credentials_invalid')
    }
    if ((mode & 0o077) !== 0) throw new ZaloCredentialsError('zalo_credentials_file_permissions')
    return parse(parseJson(text))
  }
  const { ZALO_PERSONAL_IMEI: imei, ZALO_PERSONAL_COOKIE: cookie } = env
  const userAgent = env.ZALO_PERSONAL_USER_AGENT
  if (!imei && !cookie && !userAgent) return null
  if (!imei || !cookie || !userAgent) throw new ZaloCredentialsError('zalo_credentials_invalid')
  return parse({ imei, cookie: parseJson(cookie), userAgent })
}
