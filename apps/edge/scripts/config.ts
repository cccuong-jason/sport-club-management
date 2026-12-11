/** Placeholders of wrangler.jsonc that scripts/deploy.ts fills from the environment. */
export const SERVICE_ID_VARS = ['EDGE_WEB_VPC_SERVICE_ID', 'EDGE_API_VPC_SERVICE_ID'] as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * wrangler.jsonc with the VPC service ids in place. Throws, naming the variable, when an id is
 * missing or not a UUID (the id `wrangler vpc service create` prints).
 */
export function renderConfig(template: string, env: Record<string, string | undefined>): string {
  let out = template
  for (const name of SERVICE_ID_VARS) {
    const id = env[name]?.trim() ?? ''
    if (!UUID.test(id)) {
      throw new Error(`${name} must be the id of a Workers VPC service (a UUID)`)
    }
    if (!out.includes(`\${${name}}`)) throw new Error(`wrangler.jsonc has no \${${name}}`)
    out = out.replaceAll(`\${${name}}`, id.toLowerCase())
  }
  return out
}
