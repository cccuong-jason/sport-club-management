/** "220 20% 95%" (a token's HSL channels) -> "hsl(220, 20%, 95%)", which MapLibre parses. */
export function tokenColor(channels: string, alpha = 1): string {
  const [h, s, l] = channels.trim().split(/\s+/)
  if (!h || !s || !l) return 'transparent'
  return alpha === 1 ? `hsl(${h}, ${s}, ${l})` : `hsla(${h}, ${s}, ${l}, ${alpha})`
}
