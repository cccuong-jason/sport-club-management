import { type ESLint, Linter } from 'eslint'
import { expect, test } from 'vitest'
// The repo's local ESLint plugin (plain JS module at the repo root).
import scmPlugin from '../../../tooling/eslint/scm-plugin.mjs'

const scm = scmPlugin as unknown as ESLint.Plugin

// Fixtures are built from code points so this file itself stays free of Vietnamese.
const cp = (...points: number[]) => String.fromCodePoint(...points)
const VI = `${cp(0x110)}i${cp(0x1ec3)}m danh` // "attendance"
const D_STROKE = cp(0x111)

function lint(code: string) {
  const linter = new Linter({ configType: 'flat' })
  return linter.verify(code, [
    {
      plugins: { scm },
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      rules: { 'scm/no-vietnamese': 'error' },
    },
  ])
}

test.each([
  ['string literal', `const s = '${VI}'`],
  ['template literal', `const s = \`${VI} \${1}\``],
  ['JSX text', `const el = <p>${VI}</p>`],
  ['line comment', `// ${VI}\nconst x = 1`],
  ['block comment', `/* ${VI} */ const x = 1`],
  ['identifier', `const ${D_STROKE} = 1`],
])('flags Vietnamese in a %s', (_kind, code) => {
  const messages = lint(code)
  expect(messages.map((m) => m.ruleId)).toContain('scm/no-vietnamese')
})

test('accepts English, escapes and currency symbols', () => {
  expect(
    lint(`const s = 'Attendance \\u0111 150.000 ₫'; // English\nconst el = <p>{t('x')}</p>`),
  ).toEqual([])
})
