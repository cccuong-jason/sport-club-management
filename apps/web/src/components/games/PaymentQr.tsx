import qrcode from 'qrcode-generator'

/**
 * A VietQR payload as a QR code, drawn on the server as one SVG path (no client code). Dark
 * modules on a light quiet zone in both themes, so banking apps read it in dark mode too.
 */
export function PaymentQr({ payload, label }: { payload: string; label: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(payload)
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
  }
  const size = n + 8
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-48 rounded-md bg-family-foreground"
    >
      <path d={d} className="fill-stadium" />
    </svg>
  )
}
