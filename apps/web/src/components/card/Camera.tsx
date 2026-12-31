'use client'

import * as vision from '@/lib/card-photo/vision'
import { CARD, COLLAR, FACE, SHAPE } from '@scm/card'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { openImage, type Opened } from '@/lib/card-photo/prepare'

/** The card's outline over the video, with room around it. */
const VIEW = { x: -20, y: -30, width: 340, height: 500 }
/** How often it looks whether the face is in the ring. */
const LOOK_MS = 500

/**
 * Takes a card picture: the video under the outline of the shirt, with a ring where the face goes.
 * Nothing is recorded; one picture is drawn when the button is pressed, and the camera goes off.
 */
export function Camera({
  onPicture,
  onClose,
  onChoose,
}: {
  onPicture: (opened: Opened) => void
  onClose: () => void
  /** Instead, where there is no camera or it is refused. */
  onChoose: () => void
}) {
  const t = useTranslations('Card.camera')
  const tx = useTranslations('Card.edits')
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<'opening' | 'open' | 'refused'>('opening')
  const [fits, setFits] = useState(false)

  useEffect(() => {
    const box = dialog.current
    box?.showModal()
    return () => box?.close()
  }, [])

  useEffect(() => {
    let stream: MediaStream | undefined
    let over = false
    async function open() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        })
        if (over || !video.current) return stream.getTracks().forEach((track) => track.stop())
        video.current.srcObject = stream
        await video.current.play()
        if (!over) setState('open')
      } catch {
        if (!over) setState('refused')
      }
    }
    void open()
    return () => {
      over = true
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  // Says when the face is in the ring. Where the device cannot tell, the ring alone has to do.
  useEffect(() => {
    if (state !== 'open') return
    let over = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function watch() {
      const tools = await vision.loadVision()
      const look = () => {
        const v = video.current
        if (over || !v?.videoWidth) return
        const small = openImage(v, { width: v.videoWidth, height: v.videoHeight }, true).canvas
        const face = vision.findFace(tools, small)
        // The video fills the view, so its middle is the view's middle.
        const k = Math.max(VIEW.width / small.width, VIEW.height / small.height)
        const x = face && VIEW.x + VIEW.width / 2 + (face.x - small.width / 2) * k
        const y = face && VIEW.y + VIEW.height / 2 + (face.y - small.height / 2) * k
        setFits(x !== null && y !== null && Math.hypot(x - FACE.x, y - FACE.y) < 34)
        timer = setTimeout(look, LOOK_MS)
      }
      look()
    }
    watch().catch(() => undefined)
    return () => {
      over = true
      clearTimeout(timer)
    }
  }, [state])

  const shoot = () => {
    const v = video.current
    if (v?.videoWidth) onPicture(openImage(v, { width: v.videoWidth, height: v.videoHeight }, true))
  }

  return (
    <dialog
      ref={dialog}
      className="card-camera"
      data-state={state}
      aria-label={t('title')}
      onClose={onClose}
    >
      {state === 'refused' ? (
        <div className="card-camera-refused">
          <h2 className="panel-title">{t('title')}</h2>
          <p role="alert">{t('refused')}</p>
          <div className="card-buttons">
            <button type="button" className="btn btn-primary" onClick={onChoose}>
              {tx('choose')}
            </button>
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              {t('close')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="card-camera-view">
            <video ref={video} muted playsInline aria-hidden />
            <svg
              aria-hidden
              viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`}
              data-fits={fits ? '' : undefined}
            >
              <path
                className="shade"
                fillRule="evenodd"
                d={`M${VIEW.x} ${VIEW.y}h${VIEW.width}v${VIEW.height}h${-VIEW.width}Z${SHAPE}`}
              />
              <path className="edge" d={COLLAR} />
              <ellipse className="ring" cx={FACE.x} cy={FACE.y} rx={52} ry={64} />
              <path
                className="floor"
                d={`M0 300L${CARD.width} 274V398Q300 412 286 414L16 434Q0 435 0 420Z`}
              />
            </svg>
            {/* On the green of the shirt, where the card has the name. */}
            <p role="status" className="card-camera-say">
              {t(fits ? 'fits' : 'aim')}
            </p>
          </div>
          <div className="card-camera-dock">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              {t('close')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={state !== 'open'}
              onClick={shoot}
            >
              {t('shoot')}
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}
