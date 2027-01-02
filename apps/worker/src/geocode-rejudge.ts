import { geocodeRejudgeMain } from './geocode-rejudge-cli'

const io = {
  out: (s: string) => process.stdout.write(s),
  err: (s: string) => process.stderr.write(s),
}
process.exitCode = await geocodeRejudgeMain(process.argv.slice(2), process.env, io)
