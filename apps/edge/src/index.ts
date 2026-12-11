import { proxy, type Env } from './proxy'

/** Entry point of both edge Workers (scm-web and scm-api; ADR 0050). */
const handler = {
  fetch(request: Request, env: Env): Promise<Response> {
    return proxy(request, env)
  },
}

export default handler
