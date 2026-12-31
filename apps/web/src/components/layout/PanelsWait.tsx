/** While a page of panels loads: the panels' places, without words. */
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
