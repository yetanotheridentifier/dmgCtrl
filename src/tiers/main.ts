import './tiers.css'
import snapshot from './tiers.json'
import { combine, isShown, tierOf, type LeaderRating, type Tier } from './model'
import { GEOMETRY, layoutChart, type Chart } from './layout'

/**
 * The tiers page: every rated leader by set, at its mean win rate, with a bar of one standard
 * deviation either way. Filters choose the sets and aspects; the chart refits to the page width
 * whenever they change or the page resizes, so fewer leaders mean larger art.
 */

interface Row extends LeaderRating { mean: number; sd: number; tier: Tier; id: string }

const ASPECTS = ['Vigilance', 'Command', 'Aggression', 'Cunning', 'Heroism', 'Villainy']
/** The art CDN the apps use, by set and collector number. */
const ART = 'https://cdn.swu-db.com/images/cards'
/** The aspect icons in public/, shared with the PWA. */
const icon = (aspect: string) => `${import.meta.env.BASE_URL}${aspect.toLowerCase()}.png`
/** How far the chart may grow past its natural size when few leaders are shown. */
const MAX_SCALE = 3
const LONG_PRESS_MS = 450

const rows: Row[] = (snapshot.leaders as LeaderRating[]).map(l => {
  const { mean, sd } = combine([l.greedy, l.beamReply])
  return { ...l, mean, sd, tier: tierOf(mean), id: `${l.set}_${l.number}` }
})

const sets = new Set<string>(snapshot.sets)
const aspects = new Set<string>(ASPECTS)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...kids)
  return e
}
const px = (n: number) => `${n}px`
const artTile = (r: Row, side: number) => {
  const a = el('div', { className: 'art' })
  a.style.backgroundImage = `url("${ART}/${r.set}/${r.number}.png")`
  a.style.width = a.style.height = px(side)
  return a
}
const aspectIcons = (list: string[]) => el('span', { className: 'asp' }, ...list.map(a => el('img', { src: icon(a), alt: a })))

const $ = (id: string) => document.getElementById(id)!
const fit = $('fit'), chartEl = $('chart'), tip = $('tip'), empty = $('empty')

function chip(label: string, group: Set<string>, value: string, content: (Node | string)[], extra = '') {
  const b = el('button', { type: 'button', className: `chip ${extra}`.trim(), title: label }, ...content)
  b.setAttribute('aria-pressed', 'true')
  b.setAttribute('aria-label', label)
  b.addEventListener('click', () => {
    if (group.has(value)) group.delete(value)
    else group.add(value)
    b.setAttribute('aria-pressed', String(group.has(value)))
    draw()
  })
  return b
}
$('sets').append(...snapshot.sets.map(s => chip(s, sets, s, [s])))
$('aspects').append(...ASPECTS.map(a => chip(a, aspects, a, [el('img', { src: icon(a), alt: '' })], 'aspect')))

const models = snapshot.models.map(m => `${m.name} over ${m.suites} pool suite${m.suites === 1 ? '' : 's'}`).join(' and ')
$('note').textContent =
  `Mean win rate of two AI models weighted equally (${models}), with arrows one standard deviation ` +
  'either way. Tiers: S 70%+, A 60, B 50, C 40, D 25, E below. Hover or long press a leader for details.'

let chart: Chart<Row> | null = null
let byId = new Map<string, Row>()

function draw() {
  hideTip()
  const shown = rows.filter(r => isShown(r, sets, aspects))
  const columns = snapshot.sets
    .map(set => ({ set, items: shown.filter(r => r.set === set) }))
    .filter(c => c.items.length > 0)
  empty.hidden = shown.length > 0
  fit.hidden = shown.length === 0
  chartEl.replaceChildren()
  chart = null
  if (!shown.length) return
  const c = layoutChart(columns)
  chart = c
  byId = new Map(shown.map(r => [r.id, r]))
  const parts: HTMLElement[] = []
  for (const b of c.bands) {
    const band = el('div', { className: `band band-${b.tier}` }, el('div', { className: `letter t-${b.tier}` }, b.tier))
    band.style.top = px(b.top)
    band.style.height = px(b.bottom - b.top)
    parts.push(band)
  }
  const tiles: HTMLElement[] = []
  for (const col of c.columns) {
    const line = el('div', { className: 'col' })
    line.style.left = px(col.x)
    const head = el('div', { className: 'colhead' }, col.set)
    head.style.left = px(col.x)
    head.style.width = px(col.width)
    parts.push(line, head)
    for (const p of col.points) {
      const r = p.item
      const cx = col.x + p.cx
      const bar = el('div', { className: 'err' })
      bar.style.left = px(cx - 1)
      bar.style.top = px(c.y(r.mean + r.sd))
      bar.style.height = px(c.y(r.mean - r.sd) - c.y(r.mean + r.sd))
      parts.push(bar)
      const art = GEOMETRY.art
      const b = el('button', { type: 'button', className: 'pt' }, artTile(r, art), aspectIcons(r.aspects))
      b.dataset.id = r.id
      b.setAttribute('aria-label', `${r.name}, ${r.subtitle}: tier ${r.tier}, ${r.mean.toFixed(1)}% plus or minus ${r.sd.toFixed(1)}`)
      b.style.left = px(cx - art / 2)
      b.style.top = px(p.cy - GEOMETRY.up)
      b.style.width = px(art)
      tiles.push(b)
    }
  }
  // Tiles over every bar, so no bar crosses a tile's art.
  chartEl.append(...parts, ...tiles)
  chartEl.style.width = px(c.width)
  chartEl.style.height = px(c.height)
  scale()
}

function scale() {
  if (!chart) return
  const s = Math.min(MAX_SCALE, fit.clientWidth / chart.width)
  chartEl.style.transform = `scale(${s})`
  fit.style.height = px(chart.height * s)
}

/* The details: shown while the pointer is over a leader, or after a long press on a touch screen,
   until the next touch elsewhere. Keyboard focus shows them too. */
function showTip(button: HTMLElement) {
  const r = byId.get(button.dataset.id ?? '')
  if (!r) return
  chartEl.querySelectorAll('.pt.on').forEach(e => e.classList.remove('on'))
  button.classList.add('on')
  tip.replaceChildren(
    artTile(r, 56),
    el('div', { className: 'who' },
      r.name,
      el('small', {}, r.subtitle),
      el('small', {}, `${r.set} ${r.number} `, aspectIcons(r.aspects), ` ${r.aspects.join(', ')}`),
      el('div', { className: 'nums' }, el('span', { className: `tier t-${r.tier}` }, r.tier), `${r.mean.toFixed(1)}% ± ${r.sd.toFixed(1)}`),
    ),
  )
  tip.hidden = false
  // Beside the tile, on whichever side has room, and kept on screen.
  const at = button.getBoundingClientRect()
  const box = tip.getBoundingClientRect()
  const margin = 8
  const clamp = (v: number, size: number, room: number) => Math.max(margin, Math.min(v, room - margin - size))
  const left = at.right + margin + box.width <= innerWidth - margin ? at.right + margin : at.left - margin - box.width
  tip.style.left = px(clamp(left, box.width, innerWidth))
  tip.style.top = px(clamp(at.top + at.height / 2 - box.height / 2, box.height, innerHeight))
}
function hideTip() {
  tip.hidden = true
  chartEl.querySelectorAll('.pt.on').forEach(e => e.classList.remove('on'))
}

const tileOf = (e: Event) => (e.target as Element | null)?.closest<HTMLElement>('.pt') ?? null
chartEl.addEventListener('pointerover', e => { const t = tileOf(e); if (t && e.pointerType === 'mouse') showTip(t) })
chartEl.addEventListener('pointerout', e => { const t = tileOf(e); if (t && e.pointerType === 'mouse' && !t.contains(e.relatedTarget as Node)) hideTip() })
chartEl.addEventListener('focusin', e => { const t = tileOf(e); if (t) showTip(t) })
chartEl.addEventListener('focusout', () => hideTip())

let press: { timer: number; x: number; y: number } | null = null
const cancelPress = () => { if (press) clearTimeout(press.timer); press = null }
chartEl.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return
  const t = tileOf(e)
  cancelPress()
  if (!t) return
  press = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => { press = null; showTip(t) }, LONG_PRESS_MS) }
})
chartEl.addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress() })
chartEl.addEventListener('pointerup', cancelPress)
chartEl.addEventListener('pointercancel', cancelPress)
chartEl.addEventListener('contextmenu', e => { if (tileOf(e)) e.preventDefault() })
document.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && !tileOf(e)) hideTip() })

new ResizeObserver(() => scale()).observe(fit)
draw()
