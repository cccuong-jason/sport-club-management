import { parseArgs } from 'node:util'
import { BootstrapError, type LoginGrant } from './bootstrap'
import { DB_ROLES, isPlainIdentifier, SERVICES, SERVICE_ROLES, type Service } from './roles'

/*
 * Argument parsing for `pnpm db:bootstrap` and `pnpm db:check` (pure, tested). The scripts
 * in packages/core/scripts only connect and print.
 */

export type BootstrapCli = {
  /** Explicit logins per service; empty means "the connected login, every role". */
  logins: LoginGrant[]
  extensionsSchema: string | undefined
  print: boolean
}

/**
 * `--api-login a --worker-login w --web-login x` (any subset), or `--login l` (all roles),
 * `--extensions-schema s`, `--print` (print the SQL, do not connect).
 */
export function parseBootstrapArgs(argv: string[]): BootstrapCli {
  const { values } = parseArgs({
    args: argv,
    options: {
      login: { type: 'string' },
      'api-login': { type: 'string' },
      'worker-login': { type: 'string' },
      'web-login': { type: 'string' },
      'extensions-schema': { type: 'string' },
      print: { type: 'boolean', default: false },
    },
    strict: true,
  })
  const byLogin = new Map<string, Set<string>>()
  const add = (login: string, roles: readonly string[]) => {
    if (!isPlainIdentifier(login)) throw new BootstrapError('invalid_identifier', `login ${login}`)
    const set = byLogin.get(login) ?? new Set<string>()
    for (const r of roles) set.add(r)
    byLogin.set(login, set)
  }
  if (values.login) add(values.login, DB_ROLES)
  for (const s of SERVICES) {
    const login = values[`${s}-login`]
    if (login) add(login, SERVICE_ROLES[s])
  }
  return {
    logins: [...byLogin].map(([login, roles]) => ({
      login,
      roles: DB_ROLES.filter((r) => roles.has(r)),
    })),
    extensionsSchema: values['extensions-schema'],
    print: values.print ?? false,
  }
}

/** `--service api` (repeatable); default every service. */
export function parseCheckArgs(argv: string[]): { services: Service[] } {
  const { values } = parseArgs({
    args: argv,
    options: { service: { type: 'string', multiple: true } },
    strict: true,
  })
  const services = (values.service ?? [...SERVICES]) as string[]
  for (const s of services) {
    if (!(SERVICES as readonly string[]).includes(s)) {
      throw new BootstrapError('invalid_identifier', `service ${s}`)
    }
  }
  return { services: services as Service[] }
}
