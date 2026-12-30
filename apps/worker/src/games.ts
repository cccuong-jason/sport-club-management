import { gamesMain } from './games-cli'

const io = {
  out: (s: string) => process.stdout.write(s),
  err: (s: string) => process.stderr.write(s),
}
process.exitCode = await gamesMain(process.argv.slice(2), io)
