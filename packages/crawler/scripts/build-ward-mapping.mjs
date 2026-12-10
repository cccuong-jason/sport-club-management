#!/usr/bin/env node
/*
 * Rebuilds config/ward-mapping.json: which former ward, commune or town became which current
 * unit on 1 July 2025 (ADR 0047), parsed from the 34 National Assembly Standing Committee
 * resolutions on the arrangement of commune-level units (1654/NQ-UBTVQH15 to
 * 1687/NQ-UBTVQH15, 16 June 2025). Official legal documents, not protected by copyright
 * (Intellectual Property Law, Art. 15).
 *
 *   --texts    a directory of <number>-NQ-UBTVQH15.txt files: the PDF linked from each
 *              resolution's Official Gazette page (congbao.chinhphu.vn) as `pdftotext -layout`
 *              writes it
 *   --sources  optional JSON file { "<number>-NQ-UBTVQH15": "<gazette page URL>" }; default:
 *              the pages config/ward-mapping.json records
 *
 * Usage: node scripts/build-ward-mapping.mjs --texts <dir> [--sources <file>]
 * WARD_MAPPING_DRAFT=1 writes the file even when a province does not reconcile (to inspect it).
 *
 * Every clause "the whole area of A, B and part of C ... becomes the new ward X" gives one row
 * per former unit, with its share ("whole" or "part") and the resolution number. A former unit
 * named in more than one clause, or only in part, was split: it goes to the review list, never
 * to the mapping. Units left as they were ("not arranged") map to themselves. Every new unit is
 * matched to config/wards.json (by province and name; later resolutions changed some kinds),
 * and the count each resolution states is checked against the parsed rows and the official
 * list. Any mismatch fails the build.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({
  options: { texts: { type: 'string' }, sources: { type: 'string' } },
})
if (!args.texts) throw new Error('--texts is required')

const CONFIG = new URL('../config/', import.meta.url)

// Built from code points: Prettier would turn escapes into the characters themselves.
const D_STROKE = new RegExp(`[${String.fromCodePoint(0x110, 0x111)}]`, 'g')
const NON_ASCII = new RegExp(`[${String.fromCodePoint(0x80)}-${String.fromCodePoint(0xffff)}]`, 'g')
const GAZETTE_LINE = /^.*C\S*NG B\S*O\/S\S*.*$/gm

/** Lowercase, no diacritics, one character per character (indexes stay aligned). */
const foldChars = (s) =>
  Array.from(s, (c) => c.normalize('NFD')[0].replace(D_STROKE, 'd').toLowerCase()).join('')
const key = (s) =>
  foldChars(s.normalize('NFC'))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

const areas = JSON.parse(readFileSync(new URL('areas.json', CONFIG), 'utf8')).areas.filter(
  (a) => a.kind !== 'district',
)
const provinceByKey = new Map()
for (const a of areas) {
  for (const n of [a.name, a.nameEn].filter(Boolean)) {
    provinceByKey.set(key(n).replace(/^(thanh pho|tinh) /, ''), a.id)
  }
}

const wards = JSON.parse(readFileSync(new URL('wards.json', CONFIG), 'utf8')).units
const unitsByProvince = new Map()
for (const [code, provinceId, kind, name] of wards) {
  const list = unitsByProvince.get(provinceId) ?? []
  list.push({ code, kind, name, key: key(name), exact: name.normalize('NFC').toLowerCase() })
  unitsByProvince.set(provinceId, list)
}

const KINDS = {
  phuong: 'ward',
  xa: 'commune',
  'thi tran': 'town',
  'dac khu': 'special_zone',
  // A whole former district became one unit (special zones on islands).
  huyen: 'district',
  quan: 'district',
  'thi xa': 'district',
}
const skipped = []
const KIND_WORDS = /^(?:cac )?(phuong|xa|thi tran|dac khu|huyen|quan|thi xa)\s+/

/** The current unit a resolution's new name means: exact spelling, else folded, in the province. */
function currentUnit(provinceId, name) {
  const list = unitsByProvince.get(provinceId) ?? []
  const exact = list.filter((u) => u.exact === name.normalize('NFC').toLowerCase())
  if (exact.length === 1) return exact[0]
  const folded = list.filter((u) => u.key === key(name))
  return folded.length === 1 ? folded[0] : null
}

/**
 * A list of former units: "cac phuong A, B va C (quan X)", "xa A, thi tran B". A kind word
 * carries over to the names after it; a district in brackets applies to every name since the
 * previous bracket (the resolutions write it once after a run of names).
 */
function parseList(text, pending) {
  const items = []
  let kind = null
  const parts = splitList(text)
  for (let raw of parts) {
    let district = null
    const q = /\s*\(([^)]+)\)\s*$/.exec(raw)
    if (q) {
      raw = raw.slice(0, q.index).trim()
      // "(quan X)", "(thuoc huyen X)", "(do huyen X quan ly)"; other notes ("bao gom ...") are not
      // districts and are dropped.
      const inner = q[1].trim()
      const d = /^(?:thuoc |do )?((?:huyen|quan|thi xa|thanh pho) .+?)(?: quan ly)?$/.exec(
        foldChars(inner),
      )
      if (d) {
        const start = foldChars(inner).indexOf(d[1])
        district = inner.slice(start, start + d[1].length)
      }
    }
    // The texts carry a few typos ("phan con lai cua cua xa X"): a stray leading "cua".
    const stray = /^(?:cua\s+)+/.exec(foldChars(raw))
    if (stray) raw = raw.slice(stray[0].length)
    const f = foldChars(raw)
    // Not a unit: "khu vuc bai boi ven bien" (a mudflat), "Truong ban TB1" (a firing range).
    // Unit names are capitalised; these are lower case or a known non-unit word.
    if (/^(?:khu vuc|truong ban) /.test(f)) {
      skipped.push(raw)
      continue
    }
    const m = KIND_WORDS.exec(f)
    if (m) {
      kind = KINDS[m[1]]
      raw = raw.slice(m[0].length).trim()
    } else if (/^phuong\d/.test(f)) {
      kind = 'ward'
      raw = raw.slice(6).trim()
    }
    if (!raw) continue
    if (!kind) {
      // Not an administrative unit (a firing range, a forest area): nothing an address names.
      skipped.push(raw)
      continue
    }
    const item = { kind, name: raw, district: null }
    items.push(item)
    pending.push(item)
    if (district) {
      for (const p of pending) p.district = district
      pending.length = 0
    }
  }
  return items
}

/**
 * Splits "A, B (huyen X, tinh Y) va C" into names: commas outside brackets, "va", and a kind
 * word in lower case where a comma is missing ("Thien Cam xa Nam Phuc Thang"). The PDF text
 * sometimes glues "va" to the next word ("vacac xa").
 */
function splitList(text) {
  const f = foldChars(text)
  const cuts = []
  let depth = 0
  for (let i = 0; i < f.length; i++) {
    const c = f[i]
    if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    if (depth > 0) continue
    if (c === ',') cuts.push([i, i + 1])
    const va = /^\s+va(?:\s+|(?=(?:cac|xa|phuong|thi tran|dac khu) ))/.exec(f.slice(i))
    if (va && /\s/.test(c)) cuts.push([i, i + va[0].length])
    const kind = /^\s(?=(?:xa|phuong|thi tran) \S)/.exec(f.slice(i))
    // Lower case in the original: a kind word starting a new name, not part of a name.
    if (
      kind &&
      i > 0 &&
      text[i + 1] === text[i + 1].toLowerCase() &&
      !/(?:cac|va|cua)$/.test(f.slice(0, i))
    ) {
      cuts.push([i, i + 1])
    }
  }
  const out = []
  let last = 0
  for (const [a, b] of cuts.sort((x, y) => x[0] - y[0])) {
    if (a < last) continue
    out.push(text.slice(last, a))
    last = b
  }
  out.push(text.slice(last))
  return out.map((p) => p.trim()).filter(Boolean)
}

const SEGMENT = new RegExp(
  [
    // "vaphan con lai": the PDF text glues "va" to the marker.
    '(?<![a-z])(?:va(?=phan ))?(',
    // "toan bo / mot phan dien tich tu nhien, quy mo dan so cua", with the texts' variants:
    // "va", "toan bo / mot phan quy mo dan so", no "so", "dien tich" without "tu nhien", a
    // population-only share, a missing "toan" or "cua".
    '(?:toan bo|bo|mot phan) (?:dien tich(?: tu nhien)?(?:,? (?:va )?(?:toan bo |mot phan )?quy mo dan(?: so)?)?|quy mo dan(?: so)?) (?:cua )?',
    // "phan con lai cua", "phan dien tich con lai cua", "phan quy mo dan so con lai cua"
    '|phan (?:dien tich (?:tu nhien )?|quy mo dan so )?con lai(?: cua)? ',
    ')',
  ].join(''),
  'g',
)
const TARGET = [
  // \s* : the PDF text sometimes glues the last name to it ("Pu Nhithanh xa moi ...").
  // Special zones: "thanh dac khu co ten goi la dac khu X" (no "moi"); one text has "goila".
  /\s*thanh (?:phuong|xa|dac khu)(?: moi)? co ten goi\s*la (phuong|xa|dac khu) (.+?)\.?$/,
  /\s+thanh (phuong|xa|dac khu) (.+?)\.?$/,
]

function parseClause(clause, folded) {
  let target = null
  for (const re of TARGET) {
    const m = re.exec(folded)
    if (m) {
      target = {
        at: m.index,
        kind: KINDS[m[1]],
        name: clause.slice(m.index + m[0].length - m[2].length - (m[0].endsWith('.') ? 1 : 0)),
      }
      target.name = target.name.replace(/\.$/, '').trim()
      break
    }
  }
  if (!target) return null
  const head = folded.slice(0, target.at)
  const marks = [...head.matchAll(SEGMENT)]
  if (marks.length === 0) return null
  const sources = []
  const pending = []
  marks.forEach((m, i) => {
    const start = m.index + m[0].length
    const end = i + 1 < marks.length ? marks[i + 1].index : target.at
    let text = clause.slice(start, end)
    let ftext = folded.slice(start, end)
    const after = / (?:sau khi (?:thuc hien )?sap xep|duoc dieu chinh) theo quy dinh tai .*$/.exec(
      ftext,
    )
    if (after) {
      text = text.slice(0, after.index)
      ftext = ftext.slice(0, after.index)
    }
    // Connectors before the next marker: ", " or " va " (and both).
    const tail = /(?:\s*,\s*|\s+va\s*)+$/.exec(ftext)
    if (tail) text = text.slice(0, tail.index)
    const share = /mot phan|^phan /.test(m[1]) ? 'part' : 'whole'
    // The items themselves, not copies: a district written after a later segment still
    // reaches them ("Phuong 1 va mot phan ... Phuong 4 (Quan 3)").
    for (const item of parseList(text, pending)) {
      item.share = share
      sources.push(item)
    }
  })
  return { target, sources }
}

// Default: the gazette pages the current file records.
const sources = args.sources
  ? JSON.parse(readFileSync(args.sources, 'utf8'))
  : Object.fromEntries(
      Object.entries(
        JSON.parse(readFileSync(new URL('ward-mapping.json', CONFIG), 'utf8')).source.resolutions,
      ).map(([k, v]) => [k.replace('/', '-'), v]),
    )
const rows = []
const report = []
/** Former units that lost part of their area by a boundary adjustment clause. */
const adjusted = []
for (const file of readdirSync(args.texts)
  .filter((f) => /^\d+-NQ-UBTVQH15\.txt$/.test(f))
  .sort()) {
  const resolution = file.replace(/\.txt$/, '').replace(/^(\d+)-/, '$1/')
  const raw = readFileSync(join(args.texts, file), 'utf8')
    .normalize('NFC')
    .replace(GAZETTE_LINE, ' ')
    .replace(/\s+/g, ' ')
  const folded = foldChars(raw)
  const title =
    / ve viec sap xep cac don vi hanh chinh cap xa cua (?:tinh|thanh pho) (.+?) nam 2025/.exec(
      folded,
    )
  if (!title) throw new Error(`${resolution}: no title`)
  const provinceId = provinceByKey.get(key(title[1]))
  if (!provinceId) throw new Error(`${resolution}: province "${title[1]}" unknown`)
  if (!sources[resolution.replace('/', '-')]) throw new Error(`${resolution}: no source URL`)
  const a = folded.indexOf('dieu 1.')
  const b = folded.indexOf('dieu 2.', a)
  if (a < 0 || b < 0) throw new Error(`${resolution}: no article 1`)

  // Clauses "1. ...", "2. ...": numbered in order, so a number inside a name cannot split one.
  const clauses = []
  let n = 1
  let at = folded.indexOf(' 1. ', a)
  while (at >= 0 && at < b) {
    const next = folded.indexOf(` ${n + 1}. `, at + 1)
    const end = next >= 0 && next < b ? next : b
    clauses.push({ text: raw.slice(at, end).trim(), folded: folded.slice(at, end).trim() })
    n++
    at = next >= 0 && next < b ? next : -1
  }

  let stated = null
  const formed = []
  for (const c of clauses) {
    const text = c.text.replace(/^\d+\.\s*/, '')
    const f = c.folded.replace(/^\d+\.\s*/, '')
    if (f.startsWith('sau khi sap xep,')) {
      const s = /co (\d+) don vi hanh chinh cap xa/.exec(f)
      stated = s ? Number(s[1]) : null
      // "... va 06 xa khong thuc hien sap xep la cac xa A, B (huyen X), C."
      const k = / khong thuc hien sap xep la (.+?)\.?$/.exec(f)
      if (k) {
        const listText = text.slice(
          k.index + k[0].length - k[1].length - (k[0].endsWith('.') ? 1 : 0),
        )
        for (const item of parseList(listText.replace(/\.$/, ''), [])) {
          formed.push({
            target: { kind: item.kind, name: item.name },
            sources: [{ ...item, share: 'whole' }],
          })
        }
      }
      continue
    }
    const rename =
      /^doi ten (phuong|xa|thi tran|dac khu) (.+?) thanh (phuong|xa|dac khu) (.+?)\.?$/.exec(f)
    if (rename) {
      const oldStart = f.indexOf(rename[2], 8)
      const newStart = f.lastIndexOf(rename[4])
      formed.push({
        target: { kind: KINDS[rename[3]], name: text.slice(newStart, newStart + rename[4].length) },
        sources: [
          {
            kind: KINDS[rename[1]],
            name: text.slice(oldStart, oldStart + rename[2].length),
            district: null,
            share: 'whole',
          },
        ],
      })
      continue
    }
    // "Dieu chinh mot phan dien tich tu nhien cua xa A de nhap vao xa B": a boundary
    // adjustment before the arrangement. It forms no unit, but A is split: review.
    const adjust = /^dieu chinh mot phan dien tich tu nhien(?:[^.]*?)? cua (.+?) de nhap vao /.exec(
      f,
    )
    if (adjust) {
      const start = f.indexOf(adjust[1])
      for (const item of parseList(text.slice(start, start + adjust[1].length), [])) {
        adjusted.push([provinceId, item.kind, item.name, item.district, resolution])
        // A keeps its name and the rest of its area: it counts among the units formed.
        formed.push({
          target: { kind: item.kind, name: item.name },
          sources: [{ ...item, share: 'part' }],
        })
      }
      continue
    }
    const parsed = parseClause(text, f)
    if (parsed) formed.push(parsed)
    else if (!f.startsWith('sap xep cac don vi hanh chinh cap xa')) {
      throw new Error(`${resolution}: clause not understood: ${f.slice(0, 200)}`)
    }
  }

  const official = unitsByProvince.get(provinceId)?.length ?? 0
  const unmatched = []
  const seen = new Set()
  for (const u of formed) {
    const cur = currentUnit(provinceId, u.target.name)
    if (!cur) {
      unmatched.push(u.target.name)
      continue
    }
    seen.add(cur.code)
    for (const s of u.sources) {
      rows.push([resolution, provinceId, s.kind, s.name, s.district, s.share, cur.code])
    }
  }
  report.push({
    resolution,
    provinceId,
    stated,
    parsed: formed.length,
    official,
    matched: seen.size,
    unmatched,
  })
}

// Former units: the same (province, kind, name, district) in several clauses, or a part share,
// was split between new units: review, not mapping.
const byOld = new Map()
for (const r of rows) {
  const k = [r[1], r[2], key(r[3]), r[4] ? key(r[4]) : ''].join('|')
  const list = byOld.get(k) ?? []
  list.push(r)
  byOld.set(k, list)
}
const adjustedKeys = new Set(
  adjusted.map(([p, kind, name, district]) =>
    [p, kind, key(name), district ? key(district) : ''].join('|'),
  ),
)
const review = []
for (const [k, list] of byOld) {
  const targets = new Set(list.map((r) => r[6]))
  if (targets.size > 1 || list.some((r) => r[5] === 'part') || adjustedKeys.has(k)) {
    const [, provinceId, kind, name, district] = list[0]
    review.push([provinceId, kind, name, district, [...targets].sort()])
  }
}
review.sort((a, b) => (a.join('|') < b.join('|') ? -1 : 1))
rows.sort((a, b) => (a.join('|') < b.join('|') ? -1 : 1))

for (const r of report) {
  const bad = r.unmatched.length || r.stated !== r.parsed || r.parsed !== r.matched
  console.log(
    `${bad ? 'MISMATCH' : 'ok'} ${r.resolution} ${r.provinceId}: stated ${r.stated}, parsed ${r.parsed}, matched ${r.matched}, official ${r.official}${r.unmatched.length ? `, unmatched: ${r.unmatched.map(key).join('; ')}` : ''}`,
  )
}
const failed = report.filter(
  (r) => r.unmatched.length || r.stated !== r.parsed || r.parsed !== r.matched,
)
if (failed.length && !process.env.WARD_MAPPING_DRAFT) {
  throw new Error(`${failed.length} resolutions do not reconcile; see above`)
}

const out = {
  $comment:
    'Former wards, communes and towns and the unit each became on 1 July 2025 (ADR 0047), generated by scripts/build-ward-mapping.mjs from the National Assembly Standing Committee resolutions 1654/NQ-UBTVQH15 to 1687/NQ-UBTVQH15 (Official Gazette). Official legal documents, not protected by copyright (Intellectual Property Law, Art. 15). rows: [resolution, province id, former kind, former name, former district as the resolution writes it or null, share (whole | part), current GSO code]. review: former units split between new units (any part share or several targets): [province id, kind, name, district, candidate GSO codes]; never mapped.',
  source: {
    name: 'National Assembly Standing Committee resolutions on the arrangement of commune-level units, 2025',
    gazette: 'https://congbao.chinhphu.vn/',
    resolutions: Object.fromEntries(Object.entries(sources).sort()),
    licence:
      'Official legal documents, not protected by copyright (Intellectual Property Law, Art. 15)',
  },
  counts: Object.fromEntries(
    report.map((r) => [r.provinceId, { stated: r.stated, parsed: r.parsed, official: r.official }]),
  ),
  rows,
  review,
}
const text = JSON.stringify(out, null, 2)
  .replace(/\[\n\s+([^[\]{}]*?)\n\s+\]/g, (_, inner) => `[${inner.replace(/,\n\s+/g, ', ')}]`)
  .replace(NON_ASCII, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
writeFileSync(new URL('ward-mapping.json', CONFIG), `${text}\n`)
console.log(
  `ward-mapping.json: ${rows.length} rows, ${review.length} split units for review; skipped non-units: ${skipped.map(key).join('; ') || 'none'}`,
)
