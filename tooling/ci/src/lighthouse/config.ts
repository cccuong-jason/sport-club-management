import { z } from 'zod'

/*
 * Lighthouse CI configuration (ADR 0042): which pages are measured, the lab budgets from
 * DESIGN.md section 7, and the noise tolerance of the ratchet. JS budgets are not repeated
 * here: they come from apps/web/bundle-budgets.json (public vs app pages) and the known debt
 * in apps/web/bundle-baseline.json, so there is one source of truth for JS weight.
 */

export const METRICS = ['lcpMs', 'tbtMs', 'cls', 'jsKb'] as const
export type MetricKey = (typeof METRICS)[number]

const Tolerance = z.object({
  /** Absolute slack in the metric's unit. */
  abs: z.number().nonnegative(),
  /** Relative slack as a fraction of the baseline (0.1 = 10 %). The larger of the two wins. */
  rel: z.number().nonnegative().max(1),
})
export type Tolerance = z.infer<typeof Tolerance>

const PageId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case id with dashes')

export const LighthousePage = z.object({
  id: PageId,
  /** Path on the production build, with the locale (`/vi/...`). */
  path: z.string().regex(/^\/[^\s]*$/, 'absolute path'),
  /** The Next route as `next build` prints it; picks the page's JS budget. */
  route: z.string().regex(/^\//),
  /** Test sign-in identity (e2e seed) for signed-in pages; null for public pages. */
  auth: z.enum(['e2e_admin', 'e2e_member']).nullable().default(null),
})
export type LighthousePage = z.infer<typeof LighthousePage>

export const LighthouseConfig = z
  .object({
    runs: z.number().int().min(1).max(9),
    budgets: z.object({
      lcpMs: z.number().positive(),
      tbtMs: z.number().positive(),
      cls: z.number().positive(),
    }),
    tolerance: z.object({ lcpMs: Tolerance, tbtMs: Tolerance, cls: Tolerance, jsKb: Tolerance }),
    pages: z.array(LighthousePage).min(1),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>()
    for (const [i, p] of c.pages.entries()) {
      for (const key of [`id:${p.id}`, `path:${p.path}`]) {
        if (seen.has(key)) {
          ctx.addIssue({ code: 'custom', path: ['pages', i], message: `duplicate ${key}` })
        }
        seen.add(key)
      }
    }
  })
export type LighthouseConfig = z.infer<typeof LighthouseConfig>

/** apps/web/bundle-budgets.json, the fields this check needs. */
export const BundleBudgets = z.object({
  publicKb: z.number().positive(),
  appKb: z.number().positive(),
  publicRoutes: z.array(z.string()),
})
export type BundleBudgets = z.infer<typeof BundleBudgets>

/** apps/web/bundle-baseline.json: routes over budget today, in KB gzip. */
export const BundleBaseline = z.object({ routes: z.record(z.string(), z.number().positive()) })
export type BundleBaseline = z.infer<typeof BundleBaseline>

/** Measured values that were accepted as the starting point (tooling/lighthouse/baseline.json). */
export const LighthouseBaseline = z.object({
  pages: z.record(
    PageId,
    z.object({
      lcpMs: z.number().nonnegative().optional(),
      tbtMs: z.number().nonnegative().optional(),
      cls: z.number().nonnegative().optional(),
      jsKb: z.number().nonnegative().optional(),
    }),
  ),
})
export type LighthouseBaseline = z.infer<typeof LighthouseBaseline>

export type PageBudgets = Record<MetricKey, number> & { kind: 'public' | 'app' }

/**
 * A page's budgets. JS: the route's recorded debt if it has one (it may only go down), else
 * the public or app ceiling, the same rule `check-bundle-size.mjs` applies to `next build`.
 */
export function pageBudgets(
  page: LighthousePage,
  config: LighthouseConfig,
  bundle: BundleBudgets,
  debt: BundleBaseline,
): PageBudgets {
  const kind = bundle.publicRoutes.includes(page.route) ? 'public' : 'app'
  const ceiling = kind === 'public' ? bundle.publicKb : bundle.appKb
  return {
    kind,
    lcpMs: config.budgets.lcpMs,
    tbtMs: config.budgets.tbtMs,
    cls: config.budgets.cls,
    jsKb: debt.routes[page.route] ?? ceiling,
  }
}

/** The slack allowed above a baseline value. */
export function slack(t: Tolerance, baseline: number): number {
  return Math.max(t.abs, t.rel * baseline)
}
