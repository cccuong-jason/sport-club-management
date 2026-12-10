/*
 * The web build with public env vars only (ADR 0042). Vercel builds previews with whatever
 * the project defines; the build itself must need nothing secret, so that a preview without
 * server keys still builds and no server value can be inlined into the browser bundle.
 * This module decides the exact environment of that build.
 */

/** Process plumbing a build needs, none of it configuration of ours. */
export const PASSTHROUGH = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'TERM',
  'CI',
  'NEXT_TELEMETRY_DISABLED',
  'TURBO_TELEMETRY_DISABLED',
  'COREPACK_HOME',
  'PNPM_HOME',
  'XDG_CACHE_HOME',
] as const

/** Env files Next would load from the repo root or apps/web during a production build. */
export const DOTENV_FILES = [
  '.env',
  '.env.local',
  '.env.production',
  '.env.production.local',
  'apps/web/.env',
  'apps/web/.env.local',
  'apps/web/.env.production',
  'apps/web/.env.production.local',
]

export const isPublicName = (name: string) => name.startsWith('NEXT_PUBLIC_')

export type PublicBuildEnv = {
  env: Record<string, string>
  /** Public names passed to the build, with a value or empty. */
  publicNames: string[]
}

/**
 * The build's environment: plumbing from the host, then every NEXT_PUBLIC_* name the Vercel
 * template lists, with the host's value or empty. Nothing else of the host's passes.
 */
export function publicBuildEnv(
  host: Record<string, string | undefined>,
  templateNames: string[],
): PublicBuildEnv {
  const env: Record<string, string> = {}
  for (const k of PASSTHROUGH) {
    const v = host[k]
    if (v !== undefined) env[k] = v
  }
  const publicNames = [...new Set(templateNames.filter(isPublicName))].sort()
  for (const k of publicNames) env[k] = host[k] ?? ''
  return { env, publicNames }
}

/** Names in an environment that are neither plumbing nor public. Must be empty. */
export function serverNamesIn(env: Record<string, string>): string[] {
  const plumbing = new Set<string>(PASSTHROUGH)
  return Object.keys(env)
    .filter((k) => !plumbing.has(k) && !isPublicName(k))
    .sort()
}
