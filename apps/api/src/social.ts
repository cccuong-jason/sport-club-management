import type { Context, Hono } from 'hono'
import {
  SocialPlatformParams,
  SocialSourceList,
  SocialSourceView,
  socialRoutes as r,
} from '@scm/contract'
import { listSocialSources, pauseSocialSource, resumeSocialSource, type Database } from '@scm/core'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

/*
 * Owner controls of the social sources (ADR 0033), operator token only, as role
 * scm_social_operator: the state of each platform (halted with the reason after a
 * checkpoint, CAPTCHA, login wall or rate-limit page), pause (the kill switch in the
 * database) and resume. The worker's social tick reads the state before every page load.
 */

export type SocialDeps = {
  db: Database | null
  internalAuth?: InternalAuth
  now: () => Date
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

export function mountSocialRoutes(app: Hono, deps: SocialDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const operator = (c: Context) => authorize(c, internal, 'operator')

  app.get(r.listSocialSources.path, async (c) => {
    operator(c)
    const now = deps.now()
    const items = await listSocialSources(db(), { now })
    c.header('cache-control', 'no-store')
    return reply(c, SocialSourceList, { items, asOf: now.toISOString() })
  })

  app.post(honoPath(r.pauseSocialSource.path), async (c) => {
    operator(c)
    const { platform } = SocialPlatformParams.parse(c.req.param())
    return reply(c, SocialSourceView, await pauseSocialSource(db(), { platform, now: deps.now() }))
  })

  app.post(honoPath(r.resumeSocialSource.path), async (c) => {
    operator(c)
    const { platform } = SocialPlatformParams.parse(c.req.param())
    return reply(c, SocialSourceView, await resumeSocialSource(db(), { platform, now: deps.now() }))
  })
}
