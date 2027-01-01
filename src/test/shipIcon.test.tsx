import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { ShipIcon } from '../components/shipIcon'
import { SHIP_GLYPHS } from '../data/shipGlyphs'
import { xwaPilots, xwaShips } from '../data/xwaCards'

describe('ShipIcon', () => {
  it('draws the ship\'s silhouette, hidden from screen readers and from the text', () => {
    const { container } = render(<ShipIcon ship="t65xwing" />)
    const icon = container.firstElementChild
    expect(icon).toHaveAttribute('data-glyph', SHIP_GLYPHS.t65xwing)
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(container).toHaveTextContent('')
  })

  it('draws nothing for a ship the table does not know', () => {
    expect(render(<ShipIcon ship="deathstar" />).container).toBeEmptyDOMElement()
  })

  it('has a silhouette for every ship and every pilot\'s ship', () => {
    const ships = new Set([...Object.keys(xwaShips), ...Object.values(xwaPilots).map(p => p.ship)])
    expect([...ships].filter(s => !SHIP_GLYPHS[s])).toEqual([])
  })
})
