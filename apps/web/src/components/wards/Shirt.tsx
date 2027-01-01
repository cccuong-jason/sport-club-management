/** Somebody's shirt in their colour (tokens `--person-1` to `4`). Its name stands beside it. */
export function Shirt({ who }: { who: number }) {
  return (
    <span className="ward-shirt" data-who={who}>
      <svg viewBox="0 0 118 82" aria-hidden focusable="false">
        <path d="M24 0L46 8H72L94 0L118 21L108 46L95 40V82H23V40L10 46L0 21Z" />
      </svg>
    </span>
  )
}
