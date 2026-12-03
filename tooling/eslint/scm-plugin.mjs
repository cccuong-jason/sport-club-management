// Local lint rules for this repo. Kept tiny and dependency-free.

import { hasVietnamese } from '../vietnamese.mjs'

const HEX = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![0-9a-z_-])/i
// Color functions are allowed only when they wrap a token: hsl(var(--action)).
const COLOR_FN = /(?<![a-z])(?:rgba?|hsla?|oklch|oklab|hwb|lab|lch)\(\s*(?!var\()/i
const SKIP_ATTRS = new Set(['href', 'id', 'to', 'htmlFor', 'aria-controls', 'aria-describedby'])

function colorProblem(text) {
  if (HEX.test(text)) return 'hex color'
  if (COLOR_FN.test(text)) return 'color function'
  return null
}

/** Components use design tokens (Tailwind classes or var(--token)), never raw colors. */
const noColorLiterals = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow hex/rgb/hsl color literals in component files' },
    schema: [],
    messages: {
      raw: 'Raw {{kind}} in a component. Use a design token (Tailwind class or var(--token)) from apps/web/src/styles/tokens.css.',
    },
  },
  create(context) {
    const check = (node, text) => {
      const parent = node.parent
      if (parent?.type === 'JSXAttribute' && SKIP_ATTRS.has(parent.name?.name)) return
      const kind = colorProblem(text)
      if (kind) context.report({ node, messageId: 'raw', data: { kind } })
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.raw)
      },
      JSXText(node) {
        // Visible copy may legitimately contain "#1"; only flag obvious color codes.
        if (/#[0-9a-f]{6}\b/i.test(node.value)) check(node, node.value)
      },
    }
  },
}

/**
 * @scm/core's root entry is server-only (database, crypto). Client components
 * may import only the isomorphic @scm/core/domain entry.
 */
const clientNoServerCore = {
  meta: {
    type: 'problem',
    docs: { description: "Forbid importing @scm/core from 'use client' files" },
    schema: [],
    messages: {
      server:
        "'use client' file imports @scm/core (server-only). Import pure helpers from '@scm/core/domain' or pass data from a server component.",
    },
  },
  create(context) {
    const body = context.sourceCode.ast.body
    const isClient = body.some(
      (s) => s.type === 'ExpressionStatement' && s.directive === 'use client',
    )
    if (!isClient) return {}
    return {
      ImportDeclaration(node) {
        const src = node.source.value
        if (src === '@scm/core' || (src.startsWith('@scm/core/') && src !== '@scm/core/domain')) {
          if (node.importKind === 'type') return
          context.report({ node, messageId: 'server' })
        }
      },
    }
  },
}

/**
 * Code is English. Vietnamese (user-facing copy) lives only in apps/web/src/messages/*.json
 * and reaches the UI through next-intl. Checks strings, template literals, JSX text,
 * identifiers and comments.
 */
const noVietnamese = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow Vietnamese text in source files' },
    schema: [],
    messages: {
      vi: 'Vietnamese in {{kind}}. Put user-facing copy in apps/web/src/messages/{vi,en}.json and use next-intl; write code and comments in English.',
    },
  },
  create(context) {
    const report = (node, kind, text) => {
      if (hasVietnamese(text)) context.report({ node, messageId: 'vi', data: { kind } })
    }
    return {
      Program() {
        for (const c of context.sourceCode.getAllComments()) {
          if (hasVietnamese(c.value))
            context.report({ loc: c.loc, messageId: 'vi', data: { kind: 'a comment' } })
        }
      },
      Literal(node) {
        report(node, 'a string literal', node.raw ?? String(node.value))
      },
      TemplateElement(node) {
        report(node, 'a template literal', node.value.raw)
      },
      JSXText(node) {
        report(node, 'JSX text', node.value)
      },
      Identifier(node) {
        report(node, 'an identifier', node.name)
      },
      JSXIdentifier(node) {
        report(node, 'an identifier', node.name)
      },
    }
  },
}

export default {
  meta: { name: 'eslint-plugin-scm' },
  rules: {
    'no-vietnamese': noVietnamese,
    'no-color-literals': noColorLiterals,
    'client-no-server-core': clientNoServerCore,
  },
}
