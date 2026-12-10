// Fixture upstream for the compose smoke test (no network to real providers from CI).
// Answers any POST or GET to /api/interpreter with the Overpass fixture, 404 for robots.txt
// (which robots.txt parsers treat as "allow all"), and 404 for anything else.
//   node fixture-server.mjs <fixtures dir> [port]
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'

const dir = process.argv[2]
const port = Number(process.argv[3] ?? 8080)
if (!dir) {
  process.stderr.write('usage: fixture-server.mjs <fixtures dir> [port]\n')
  process.exit(2)
}
const overpass = await readFile(join(dir, 'overpass-district.json'))

createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://fixtures').pathname
  // Drain the body so keep-alive clients are not left waiting.
  req.resume()
  req.on('end', () => {
    process.stdout.write(`${JSON.stringify({ method: req.method, path })}\n`)
    if (path === '/api/interpreter') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(overpass)
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found\n')
  })
}).listen(port, '0.0.0.0', () => {
  process.stdout.write(`${JSON.stringify({ event: 'fixtures_listening', port })}\n`)
})
