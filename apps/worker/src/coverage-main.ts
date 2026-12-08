import { coverageMain } from './coverage-cli'

const io = {
  out: (s: string) => process.stdout.write(s),
  err: (s: string) => process.stderr.write(s),
}
process.exitCode = await coverageMain(process.argv.slice(2), process.env, io)
