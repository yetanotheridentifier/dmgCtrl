// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { GEOMETRY, layoutChart, rectsOf, type Rect } from '../tiers/layout'

const touches = (a: Rect, b: Rect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** A spread of leaders bunched where packing is hardest: many near one mean, some long bars. */
function crowd(seed: number, n: number) {
  let s = seed
  const rand = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32)
  return Array.from({ length: n }, (_, i) => ({ id: `${seed}-${i}`, mean: 45 + rand() * 15, sd: rand() * 9 }))
}

describe('the tier chart layout', () => {
  const columns = [
    { set: 'SOR', items: crowd(1, 18) },
    { set: 'SHD', items: crowd(2, 18) },
    { set: 'IC27', items: crowd(3, 8) },
  ]
  const chart = layoutChart(columns)

  it('keeps the columns in the order given', () => {
    expect(chart.columns.map(c => c.set)).toEqual(['SOR', 'SHD', 'IC27'])
    for (let i = 1; i < chart.columns.length; i++) {
      const prev = chart.columns[i - 1]
      expect(chart.columns[i].x).toBeGreaterThanOrEqual(prev.x + prev.width)
    }
    const last = chart.columns.at(-1)!
    expect(chart.width).toBe(last.x + last.width)
  })

  it('packs every leader so that no tile or bar touches another in its column', () => {
    for (const col of chart.columns) {
      const rects = col.points.flatMap(p => rectsOf(p.cx, p.item.mean, p.item.sd, chart.y))
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          // A leader's own tile and bar meet by design; only rectangles of different leaders count.
          if (Math.floor(i / 2) === Math.floor(j / 2)) continue
          expect(touches(rects[i], rects[j]), `${col.set} ${i} ${j}`).toBe(false)
        }
      }
      for (const p of col.points) {
        expect(p.cx - GEOMETRY.art / 2).toBeGreaterThanOrEqual(0)
        expect(p.cx + GEOMETRY.art / 2).toBeLessThanOrEqual(col.width)
      }
    }
  })

  it('places each leader at its mean', () => {
    for (const col of chart.columns) {
      for (const p of col.points) expect(p.cy).toBe(chart.y(p.item.mean))
    }
  })

  it('draws only the tier bands inside the range shown', () => {
    const narrow = layoutChart([{ set: 'SOR', items: [{ id: 'a', mean: 55, sd: 1 }, { id: 'b', mean: 62, sd: 1 }] }])
    expect(narrow.bands.map(b => b.tier)).toEqual(['A', 'B'])
    for (const b of narrow.bands) {
      expect(b.top).toBeGreaterThanOrEqual(GEOMETRY.top)
      expect(b.bottom).toBeLessThanOrEqual(narrow.height - GEOMETRY.bottom)
      expect(b.bottom).toBeGreaterThan(b.top)
    }
  })

  it('lays out nothing for no leaders', () => {
    const empty = layoutChart([])
    expect(empty.columns).toEqual([])
    expect(empty.bands).toEqual([])
  })
})
