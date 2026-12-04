import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LoginQRCallbackEventType, Zalo } from 'zca-js'

/*
 * `pnpm --filter @scm/worker zalo:login [--out <file>]`: logs the owner's personal Zalo
 * account in by QR code (ADR 0032) and writes the session credentials to a file readable
 * by its owner only (0600). The QR image goes next to it; scan it with the Zalo app of the
 * account. Nothing secret is printed: not the cookie, not the imei, not the user agent.
 * Point ZALO_PERSONAL_CREDENTIALS_FILE at the file, then restart the agent worker.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

export function writeCredentialsFile(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, `${JSON.stringify(data)}\n`, { mode: 0o600 })
  // An existing file keeps its old mode on write: force it.
  chmodSync(path, 0o600)
}

/** `--out <file>`, else the configured credentials file, else `.data/zalo-personal.json`. */
export function outPath(argv: string[], configured: string | undefined): string {
  const i = argv.indexOf('--out')
  const given = i >= 0 ? argv[i + 1] : configured
  return resolve(given || `${REPO_ROOT}.data/zalo-personal.json`)
}

/** The slice of zca-js the login uses (tests pass a fake). */
export type QrLogin = Pick<Zalo, 'loginQR'>

/**
 * Runs the QR login and writes the session to `out`. Progress goes to `say`; nothing secret
 * is ever passed to it.
 */
export async function loginToFile(
  out: string,
  zalo: QrLogin,
  say: (line: string) => void,
  write: (path: string, data: unknown) => void = writeCredentialsFile,
) {
  const qrPath = resolve(dirname(out), 'zalo-login-qr.png')
  let saved = false
  await zalo.loginQR({ qrPath }, async (event) => {
    switch (event.type) {
      case LoginQRCallbackEventType.QRCodeGenerated:
        await event.actions.saveToFile(qrPath)
        say(`QR code saved to ${qrPath}. Scan it with the Zalo app.`)
        return
      case LoginQRCallbackEventType.QRCodeExpired:
        say('QR code expired; a new one is generated.')
        event.actions.retry()
        return
      case LoginQRCallbackEventType.QRCodeScanned:
        say('Scanned. Confirm the login in the Zalo app.')
        return
      case LoginQRCallbackEventType.QRCodeDeclined:
        say('Login declined in the app.')
        event.actions.abort()
        return
      case LoginQRCallbackEventType.GotLoginInfo:
        write(out, {
          imei: event.data.imei,
          cookie: event.data.cookie,
          userAgent: event.data.userAgent,
        })
        saved = true
        say(`Session saved to ${out} (mode 0600).`)
        return
    }
  })
  return { saved }
}

async function main() {
  const out = outPath(process.argv.slice(2), process.env.ZALO_PERSONAL_CREDENTIALS_FILE)
  const zalo = new Zalo({ logging: false, checkUpdate: false, selfListen: false })
  const { saved } = await loginToFile(out, zalo, (l) => process.stdout.write(`${l}\n`))
  process.exit(saved ? 0 : 1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    process.stderr.write(`zalo login failed: ${e instanceof Error ? e.name : 'unknown'}\n`)
    process.exit(1)
  })
}
