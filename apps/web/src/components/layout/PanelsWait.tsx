/**
 * While a page of panels loads: the panels' places, without words. Not for a page whose links only
 * change its own query (calendar, seasons): with a loading.tsx, Next 15.5 now and then loses such a
 * step (5 of 92 tries, none of 120 without).
 */
export function PanelsWait() {
  return (
    <div className="panels" aria-busy="true">
      <div className="ground-head h-11" />
      <div className="panel panel-wait" />
      <div className="panel panel-wait" />
      <div className="panel panel-wait" />
    </div>
  )
}
