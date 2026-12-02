import { serve } from '@hono/node-server'
import { createApp } from './app'
import { initObservability } from './observability'

await initObservability()

const port = Number(process.env.PORT ?? 4000)
const hostname = process.env.HOST ?? '127.0.0.1'

serve({ fetch: createApp().fetch, port, hostname }, (info) => {
  console.log(`api listening on http://${info.address}:${info.port}`)
})
