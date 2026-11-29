import { TIERS, valueRange, type Tier } from './model'

/**
 * The chart's natural geometry, in CSS pixels before it is scaled to the page width. A leader is a
 * square art tile with its aspect icons below, centred on its mean, and a bar of one standard
 * deviation either way with an arrowhead at each end.
 */
export const GEOMETRY = {
  /** Height of one percentage point. */
  px: 18,
  /** Room above the top of the range for the set names, and below the bottom. */
  top: 40,
  bottom: 8,
  /** The tier letters down the left edge. */
  axis: 44,
  /** Side of the art tile. */
  art: 40,
  /** A tile's reach above its mean, and below it to the bottom of its aspect icons. */
  up: 21,
  down: 37,
  /** Half the width of a bar's arrowheads, and how far an arrowhead reaches past the bar's end. */
  barHalf: 7,
  head: 9,
  /** Inside each column, either side. */
  pad: 8,
  /** The least clearance between two leaders. */
  gap: 2,
}

export interface Rect { left: number; right: number; top: number; bottom: number }

/** A leader's tile and its bar, as two rectangles, with its centre at `cx`. */
export function rectsOf(cx: number, mean: number, sd: number, y: (v: number) => number, g = GEOMETRY): [Rect, Rect] {
  return [
    { left: cx - g.art / 2, right: cx + g.art / 2, top: y(mean) - g.up, bottom: y(mean) + g.down },
    { left: cx - g.barHalf, right: cx + g.barHalf, top: y(mean + sd) - g.head, bottom: y(mean - sd) + g.head },
  ]
}

export interface Placed<T> { item: T; cx: number; cy: number }
export interface Column<T> { set: string; x: number; width: number; points: Placed<T>[] }
export interface Band { tier: Tier; top: number; bottom: number }
export interface Chart<T> {
  width: number
  height: number
  lo: number
  hi: number
  y: (v: number) => number
  columns: Column<T>[]
  bands: Band[]
}

/**
 * Packs one column: each leader, longest bar first, slides right from the column's left edge until
 * neither its tile nor its bar comes within `gap` of anything already placed. Position across the
 * column carries no meaning; it only keeps leaders apart.
 */
function packColumn<T extends { mean: number; sd: number }>(items: readonly T[], y: (v: number) => number, g: typeof GEOMETRY) {
  const placed: Rect[] = []
  const near = (a: Rect) => placed.some(b =>
    a.left < b.right + g.gap && b.left < a.right + g.gap && a.top < b.bottom + g.gap && b.top < a.bottom + g.gap)
  let right = 0
  const points: Placed<T>[] = []
  for (const item of [...items].sort((a, b) => b.sd - a.sd)) {
    let cx = g.pad + g.art / 2
    while (rectsOf(cx, item.mean, item.sd, y, g).some(near)) cx += 2
    placed.push(...rectsOf(cx, item.mean, item.sd, y, g))
    points.push({ item, cx, cy: y(item.mean) })
    right = Math.max(right, cx + g.art / 2)
  }
  return { points, width: Math.max(right, g.art) + g.pad }
}

/** The whole chart: columns left to right in the order given, over the range their leaders reach. */
export function layoutChart<T extends { mean: number; sd: number }>(
  columns: ReadonlyArray<{ set: string; items: readonly T[] }>,
  g = GEOMETRY,
): Chart<T> {
  const all = columns.flatMap(c => c.items)
  const { lo, hi } = all.length ? valueRange(all) : { lo: 0, hi: 0 }
  const y = (v: number) => g.top + (hi - v) * g.px
  const height = g.top + (hi - lo) * g.px + g.bottom
  let x = g.axis
  const laid = columns.map(c => {
    const { points, width } = packColumn(c.items, y, g)
    const col = { set: c.set, x, width, points }
    x += width
    return col
  })
  const bands: Band[] = []
  if (all.length) {
    TIERS.forEach(({ tier, min }, i) => {
      const max = i === 0 ? Infinity : TIERS[i - 1].min
      const top = y(Math.min(max, hi))
      const bottom = y(Math.max(min, lo))
      if (bottom > top) bands.push({ tier, top, bottom })
    })
  }
  return { width: x, height, lo, hi, y, columns: laid, bands }
}
