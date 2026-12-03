import { expect, test } from 'vitest'
import en from '@/messages/en.json'
import vi from '@/messages/vi.json'

type Tree = { [key: string]: string | Tree }

function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') out.set(key, v)
    else for (const [kk, vv] of leaves(v, key)) out.set(kk, vv)
  }
  return out
}

/** Index of the brace that closes the one at `open`. */
function closing(message: string, open: number): number {
  let depth = 0
  for (let i = open; i < message.length; i++) {
    if (message[i] === '{') depth++
    else if (message[i] === '}' && --depth === 0) return i
  }
  throw new Error(`unbalanced braces in "${message}"`)
}

/**
 * ICU argument names a message uses, including those inside plural/select branches
 * ("{count, plural, one {# {name}} other {...}}" gives count and name; branch text is not an argument).
 */
function argumentsOf(message: string, found = new Set<string>()): string[] {
  let i = message.indexOf('{')
  while (i !== -1) {
    const end = closing(message, i)
    const [name = '', type = '', ...rest] = message.slice(i + 1, end).split(',')
    found.add(name.trim())
    if (['plural', 'select', 'selectordinal'].includes(type.trim())) {
      const branches = rest.join(',')
      let b = branches.indexOf('{')
      while (b !== -1) {
        const e = closing(branches, b)
        argumentsOf(branches.slice(b + 1, e), found)
        b = branches.indexOf('{', e)
      }
    }
    i = message.indexOf('{', end)
  }
  return [...found].sort()
}

const viLeaves = leaves(vi as Tree)
const enLeaves = leaves(en as Tree)

test('vi.json and en.json have identical key sets', () => {
  const onlyVi = [...viLeaves.keys()].filter((k) => !enLeaves.has(k))
  const onlyEn = [...enLeaves.keys()].filter((k) => !viLeaves.has(k))
  expect({ onlyVi, onlyEn }).toEqual({ onlyVi: [], onlyEn: [] })
})

test('every message uses the same arguments in both locales', () => {
  const mismatched = [...viLeaves]
    .filter(
      ([k, v]) => enLeaves.has(k) && argumentsOf(v).join() !== argumentsOf(enLeaves.get(k)!).join(),
    )
    .map(([k]) => k)
  expect(mismatched).toEqual([])
})

test('no message is empty', () => {
  const empty = [...viLeaves, ...enLeaves].filter(([, v]) => v.trim() === '').map(([k]) => k)
  expect(empty).toEqual([])
})
