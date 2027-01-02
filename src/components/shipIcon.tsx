import './shipIcon.css'
import { SHIP_GLYPHS } from '../data/shipGlyphs'

// A ship's silhouette, drawn in the text colour so it follows the row it sits in. It always sits
// beside the ship's or pilot's name, so it is hidden from screen readers. Nothing for a ship the
// table doesn't know. A font rather than inline SVG: the outlines are four times its size.
export function ShipIcon({ ship, size = 28, style }: { ship: string; size?: number; style?: React.CSSProperties }) {
  const glyph = SHIP_GLYPHS[ship]
  if (!glyph) return null
  return (
    <span
      className="ship-icon"
      data-glyph={glyph}
      aria-hidden="true"
      style={{ fontFamily: 'xwing-miniatures-ships', fontSize: `${size}px`, fontWeight: 400, width: `${size}px`, height: `${size}px`, lineHeight: `${size}px`, display: 'inline-flex', justifyContent: 'center', flexShrink: 0, ...style }}
    />
  )
}
