'use client'

import * as vision from '@/lib/card-photo/vision'
import {
  CARD_VIEW,
  clampPlace,
  coloursOf,
  fillScale,
  HEADROOM,
  firstPlace,
  hexOf,
  MAX_ZOOM,
  placeOf,
  placeTransform,
  positionOf,
  READY_COLOURS,
  zoomPlace,
  type Face,
  type Place,
} from '@scm/card'
import type { CardColour, CardDesign, OwnCardFace } from '@scm/contract'
import { useTranslations } from 'next-intl'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { removeCardPhoto, saveCard } from '@/app/[locale]/(main)/profile/card/actions'
import { useActionToast } from '@/hooks/use-action'
import { Dock, Segmented } from '@/components/layout/parts'
import { useRouter } from '@/i18n/routing'
import { cutOut, finish, goodCut, openFile, type Opened } from '@/lib/card-photo/prepare'
import { frontOf, type CardView } from './art'
import { Camera } from './Camera'

/** A picture that is being placed. It exists in this page only. */
type Draft = {
  opened: Opened
  /** Without its background; null where that did not work out. */
  cut: HTMLCanvasElement | null
  face: Face | null
  /** What to show, for each of the two. */
  hrefs: { original: string; cut: string | null }
}
const PARTS = ['photo', 'design', 'colour'] as const
type Note = 'working' | 'ready' | 'noFace' | 'poorCut' | 'noTool' | 'small' | 'unreadable'

const hrefOf = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<string>((done) =>
    canvas.toBlob((b) => done(b ? URL.createObjectURL(b) : canvas.toDataURL(type)), type, 0.9),
  )

const STEPS: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-6, 0],
  ArrowRight: [6, 0],
  ArrowUp: [0, -6],
  ArrowDown: [0, 6],
}

export function CardEditor({
  card,
  face,
  depths,
  say,
}: {
  card: CardView
  face: OwnCardFace
  /** The depths a colour can have (CARD_DEPTH), handed over: the contract's code stays on the server. */
  depths: { min: number; max: number }
  say: string
}) {
  const t = useTranslations('Card')
  const tx = useTranslations('Card.edits')
  const tl = useTranslations('Lead.edit')
  const toast = useActionToast()
  const router = useRouter()
  const [design, setDesign] = useState<CardDesign>(face.design)
  const [colour, setColour] = useState<CardColour | null>(face.colour)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [cut, setCut] = useState(true)
  const [place, setPlace] = useState<Place | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [part, setPart] = useState<(typeof PARTS)[number]>('photo')
  const [camera, setCamera] = useState(false)
  const [pending, start] = useTransition()
  const file = useRef<HTMLInputElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  /** Which picture was started last: an earlier one that ends later is dropped. */
  const turn = useRef(0)

  const cutting = Boolean(draft?.cut) && cut
  const size = draft?.opened.canvas
  const room = cutting ? HEADROOM : 0
  const at = useMemo(
    () => place ?? (card.photo && !draft ? placeOf(card.photo, card.photo.position) : null),
    [place, card.photo, draft],
  )

  // The markup is made anew for a colour or a picture, never while dragging: only `at` moves then.
  const html = useMemo(() => {
    const photo = draft
      ? {
          href: cutting ? draft.hrefs.cut! : draft.hrefs.original,
          width: draft.opened.canvas.width,
          height: draft.opened.canvas.height,
          cutout: cutting,
          position: { x: 0.5, y: 0.5, zoom: 1 },
        }
      : card.photo
    return frontOf({ ...card, design, colour, photo })
  }, [card, design, colour, draft, cutting])
  useEffect(() => {
    if (at)
      svg.current?.querySelector('[data-photo]')?.setAttribute('transform', placeTransform(at))
  }, [html, at])

  const drop = (d: Draft | null) => {
    if (d) for (const href of Object.values(d.hrefs)) if (href) URL.revokeObjectURL(href)
  }
  const live = useRef<Draft | null>(null)
  useEffect(() => {
    if (live.current !== draft) drop(live.current)
    live.current = draft
  }, [draft])
  useEffect(() => () => drop(live.current), [])

  async function begin(open: () => Promise<Opened> | Opened) {
    const mine = ++turn.current
    setCamera(false)
    setNote('working')
    let opened: Opened
    try {
      opened = await open()
    } catch {
      if (mine === turn.current) setNote('unreadable')
      return
    }
    const { canvas } = opened
    let found: Face | null = null
    let without: HTMLCanvasElement | null = null
    let result: Note
    try {
      const tools = await vision.loadVision()
      found = vision.findFace(tools, canvas)
      const mask = found && vision.personMask(tools, canvas)
      if (found && mask && goodCut(mask, canvas, found)) without = cutOut(canvas, mask)
      result = !found ? 'noFace' : !without ? 'poorCut' : opened.small ? 'small' : 'ready'
    } catch {
      result = 'noTool'
    }
    const hrefs = {
      original: await hrefOf(canvas, 'image/jpeg'),
      cut: without && (await hrefOf(without, 'image/png')),
    }
    const next = { opened, cut: without, face: found, hrefs }
    if (mine !== turn.current) return drop(next)
    setDraft(next)
    setCut(true)
    setPlace(firstPlace(canvas, found, without ? HEADROOM : 0))
    setNote(result)
  }

  const move = (dx: number, dy: number) => {
    if (size && place)
      setPlace(clampPlace(size, { ...place, x: place.x + dx, y: place.y + dy }, room))
  }
  const pointer = {
    onPointerDown: (e: PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { x: e.clientX, y: e.clientY }
    },
    onPointerMove: (e: PointerEvent) => {
      if (!drag.current) return
      const k = 300 / e.currentTarget.clientWidth
      move((e.clientX - drag.current.x) * k, (e.clientY - drag.current.y) * k)
      drag.current = { x: e.clientX, y: e.clientY }
    },
    onPointerUp: () => (drag.current = null),
    onPointerCancel: () => (drag.current = null),
    onKeyDown: (e: KeyboardEvent) => {
      const step = STEPS[e.key]
      if (!step) return
      e.preventDefault()
      move(...step)
    },
  }

  const save = () =>
    start(async () => {
      let photo = null
      if (draft && place) {
        const { data } = await finish(cutting ? draft.cut! : draft.opened.canvas, place, cutting)
        photo = { data, cutout: cutting }
      }
      const r = await saveCard({ design, colour }, photo)
      toast(r)
      if (r.success) router.push('/profile')
    })
  const remove = () => {
    turn.current++
    setNote(null)
    setPlace(null)
    if (draft) return setDraft(null)
    start(async () => {
      toast(await removeCardPhoto())
      router.refresh()
    })
  }

  /** Back to the card as it is saved. */
  const undo = () => {
    turn.current++
    setNote(null)
    setPlace(null)
    setDraft(null)
    setDesign(face.design)
    setColour(face.colour)
  }
  const changed = draft !== null || design !== face.design || colour !== face.colour

  const hue = colour?.hue ?? 145
  const depth = colour?.depth ?? 42
  const swatch = (c: { base: string; field: string }) =>
    ({ '--one': c.base, '--two': c.field }) as CSSProperties
  const track = (stops: string[]) =>
    ({ '--track': `linear-gradient(90deg, ${stops.join(',')})` }) as CSSProperties

  return (
    <div className="card-editor">
      <div className="card-editor-view">
        <p className="sr-only">{say}</p>
        <div
          className="pcard"
          data-moves={place ? '' : undefined}
          {...(place && {
            ...pointer,
            role: 'application',
            tabIndex: 0,
            'aria-label': `${tx('place')}. ${tx('drag')}`,
          })}
        >
          <svg
            ref={svg}
            aria-hidden
            className="pcard-front"
            viewBox={CARD_VIEW}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>

      <div className="card-sheet">
        <Segmented
          label={t('edit')}
          current={part}
          onPick={setPart}
          options={PARTS.map((id) => ({ id, label: tx(id) }))}
        />
        <section aria-label={tx('photo')} hidden={part !== 'photo'}>
          <p className="panel-say">{tl('photo')}</p>
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-label={tx('choose')}
            onChange={(e) => {
              const picked = e.target.files?.[0]
              e.target.value = ''
              if (picked) void begin(() => openFile(picked))
            }}
          />
          <div className="card-buttons" data-pair="">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => file.current?.click()}
            >
              {tx('choose')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setCamera(true)}>
              {tx('take')}
            </button>
          </div>
          <p role="status" className="card-note">
            {note ? tx(note) : face.photoHidden && !draft ? tx('hidden') : ''}
          </p>
          {draft && place && size && (
            <div className="card-place">
              {draft.cut && (
                <label className="card-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={cut}
                    onChange={(e) => {
                      setCut(e.target.checked)
                      setPlace(firstPlace(size, draft.face, e.target.checked ? HEADROOM : 0))
                    }}
                  />
                  {tx('cut')}
                </label>
              )}
              <label className="card-range">
                {tx('zoom')}
                <input
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.02}
                  value={positionOf(size, place).zoom}
                  onChange={(e) =>
                    setPlace(zoomPlace(size, place, fillScale(size) * Number(e.target.value), room))
                  }
                />
              </label>
              <p className="panel-text">{tx('drag')}</p>
              <button
                type="button"
                className="btn btn-quiet btn-small self-start"
                onClick={() => setPlace(firstPlace(size, draft.face, room))}
              >
                {tx('again')}
              </button>
            </div>
          )}
          {(draft || card.photo) && (
            <button
              type="button"
              className="btn btn-quiet btn-small mt-3"
              disabled={pending}
              onClick={remove}
            >
              {tx('remove')}
            </button>
          )}
        </section>

        <fieldset hidden={part !== 'design'}>
          <legend className="sr-only">{tx('design')}</legend>
          <p className="panel-say">{tl('design')}</p>
          <div className="card-designs">
            {face.designs.map((d) => (
              <label key={d.id} data-locked={d.earned ? undefined : ''}>
                <input
                  type="radio"
                  name="design"
                  checked={design === d.id}
                  disabled={!d.earned}
                  onChange={() => setDesign(d.id)}
                />
                <svg
                  aria-hidden
                  viewBox={CARD_VIEW}
                  dangerouslySetInnerHTML={{
                    __html: frontOf({
                      ...card,
                      id: `design-${d.id}`,
                      design: d.id,
                      colour: null,
                      photo: null,
                    }),
                  }}
                />
                <b>{t(`design.${d.id}`)}</b>
                <span>{t(`how.${d.id}`, { need: d.need })}</span>
                {!d.earned && <span>{t('progress', { have: d.have, need: d.need })}</span>}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset hidden={part !== 'colour'}>
          <legend className="sr-only">{tx('colour')}</legend>
          <div className="panel-head">
            <h2 className="panel-title">{tx('cardColour')}</h2>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              aria-pressed={colour === null}
              onClick={() => setColour(null)}
            >
              {tx('ownColour')}
            </button>
          </div>
          <p className="panel-say">{tl('colour')}</p>
          <div className="card-colours">
            {READY_COLOURS.map((c, i) => (
              <label key={c.hue} style={swatch(coloursOf(design, card.sport, c))}>
                <input
                  type="radio"
                  name="colour"
                  aria-label={tx('ready_colour', { number: i + 1 })}
                  checked={colour?.hue === c.hue && colour.depth === c.depth}
                  onChange={() => setColour({ ...c })}
                />
              </label>
            ))}
          </div>
          <label className="card-range">
            {tx('yourColour')}
            <input
              type="range"
              min={0}
              max={359}
              value={hue}
              style={track(Array.from({ length: 13 }, (_, i) => hexOf(0.6, i * 30)))}
              onChange={(e) => setColour({ hue: Number(e.target.value), depth })}
            />
          </label>
          <label className="card-range">
            {tx('depth')}
            <input
              type="range"
              min={depths.min}
              max={depths.max}
              value={depth}
              style={track([0.26, 0.42, 0.57, 0.72, 0.88].map((l) => hexOf(l, hue)))}
              onChange={(e) => setColour({ hue, depth: Number(e.target.value) })}
            />
          </label>
        </fieldset>
      </div>
      <Dock label={t('edit')}>
        <button
          type="button"
          className="btn btn-secondary card-undo"
          disabled={pending || !changed}
          onClick={undo}
        >
          {tx('undo')}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || note === 'working'}
          onClick={save}
        >
          {tx(pending ? 'saving' : 'save')}
        </button>
      </Dock>
      {camera && (
        <Camera
          onPicture={(opened) => void begin(() => opened)}
          onClose={() => setCamera(false)}
          onChoose={() => {
            setCamera(false)
            file.current?.click()
          }}
        />
      )}
    </div>
  )
}
