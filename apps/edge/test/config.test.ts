import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderConfig, SERVICE_ID_VARS } from '../scripts/config'

const template = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
const WEB_ID = '0f3c2a8e-1b2d-4c5e-8f90-123456789abc'
const API_ID = 'A1B2C3D4-E5F6-4789-8abc-def012345678'

/** wrangler.jsonc without its comments and trailing commas, as JSON. */
function parse(text: string) {
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')) as {
    main: string
    workers_dev: boolean
    env: Record<
      string,
      {
        name: string
        workers_dev: boolean
        preview_urls: boolean
        vars: Record<string, string>
        vpc_services: { binding: string; service_id: string }[]
      }
    >
  }
}

describe('wrangler.jsonc', () => {
  it('defines the two Workers, each with one ORIGIN binding to a VPC service, on workers.dev', () => {
    const cfg = parse(
      renderConfig(template, { EDGE_WEB_VPC_SERVICE_ID: WEB_ID, EDGE_API_VPC_SERVICE_ID: API_ID }),
    )
    expect(cfg.main).toBe('src/index.ts')
    expect(Object.keys(cfg.env)).toEqual(['web', 'api'])
    expect(cfg.env.web!.name).toBe('scm-web')
    expect(cfg.env.api!.name).toBe('scm-api')
    for (const [target, e] of Object.entries(cfg.env)) {
      expect(e.workers_dev, target).toBe(true)
      expect(e.preview_urls, target).toBe(false)
      expect(e.vars.TARGET).toBe(target)
      expect(Number(e.vars.MAX_BODY_BYTES)).toBeGreaterThan(0)
      expect(e.vpc_services.map((v) => v.binding)).toEqual(['ORIGIN'])
    }
    expect(cfg.env.web!.vpc_services[0]!.service_id).toBe(WEB_ID)
    expect(cfg.env.api!.vpc_services[0]!.service_id).toBe(API_ID.toLowerCase())
  })
})

describe('renderConfig', () => {
  it('names the missing or malformed id', () => {
    expect(() => renderConfig(template, { EDGE_API_VPC_SERVICE_ID: API_ID })).toThrow(
      /EDGE_WEB_VPC_SERVICE_ID/,
    )
    expect(() =>
      renderConfig(template, { EDGE_WEB_VPC_SERVICE_ID: WEB_ID, EDGE_API_VPC_SERVICE_ID: 'abc' }),
    ).toThrow(/EDGE_API_VPC_SERVICE_ID/)
  })

  it('refuses a template without the placeholder', () => {
    const ids = { EDGE_WEB_VPC_SERVICE_ID: WEB_ID, EDGE_API_VPC_SERVICE_ID: API_ID }
    expect(() => renderConfig('{}', ids)).toThrow(/has no/)
    expect(SERVICE_ID_VARS).toHaveLength(2)
  })
})
