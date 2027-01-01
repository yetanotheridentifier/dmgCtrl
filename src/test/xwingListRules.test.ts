import { describe, it, expect } from 'vitest'
import {
  addBlock,
  atCurrentCost,
  defaultListName,
  factionShips,
  listFaction,
  listProblems,
  pointsCheck,
  pilotProblems,
  saveStatus,
} from '../utils/xwingListRules'
import type { XwingPilot } from '../utils/parseXwsText'
import { xwaPilots } from '../data/xwaCards'

// Real pilots from the XWA table, at their table points.
const p = (id: string): XwingPilot => ({ name: id, ship: xwaPilots[id].ship, points: xwaPilots[id].points })

describe('xwingListRules', () => {

  // --- What can be added ---

  it('a unique pilot already in the list cannot be added again', () => {
    expect(addBlock([p('howlrunner')], 'howlrunner')).toBe('unique')
  })

  it('a unique character blocks another card of the same name (a scenario variant)', () => {
    expect(addBlock([p('hansolo-modifiedyt1300lightfreighter')], 'hansolo-battleofyavin')).toBe('unique')
  })

  it('a generic pilot without a limit can be added any number of times', () => {
    const list = [p('academypilot'), p('academypilot'), p('academypilot'), p('academypilot')]
    expect(addBlock(list, 'academypilot')).toBeNull()
  })

  it('a generic pilot at its per-squad limit cannot be added again', () => {
    expect(addBlock([p('isbjingoist')], 'isbjingoist')).toBeNull()
    expect(addBlock([p('isbjingoist'), p('isbjingoist')], 'isbjingoist')).toBe('limit')
  })

  it('nothing can be added to a list of 8 ships', () => {
    const eight = Array.from({ length: 8 }, () => p('academypilot'))
    expect(addBlock(eight, 'blacksquadronace')).toBe('ships')
  })

  // --- Problems with a list ---

  it('a list of legal pilots has no pilot problems', () => {
    expect(pilotProblems([p('howlrunner'), p('isbjingoist'), p('isbjingoist'), p('academypilot')])).toEqual([])
  })

  it('names a unique pilot that appears twice', () => {
    expect(pilotProblems([p('howlrunner'), p('howlrunner'), p('academypilot')])).toEqual([
      '"Howlrunner" is unique: only one per list.',
    ])
  })

  it('names a generic pilot over its limit', () => {
    expect(pilotProblems([p('isbjingoist'), p('isbjingoist'), p('isbjingoist')])).toEqual([
      'ISB Jingoist: limit 2 per list, this list has 3.',
    ])
  })

  it('ignores pilots missing from the table', () => {
    const unknown = { name: 'notapilot', ship: 'tielnfighter', points: 5 }
    expect(pilotProblems([unknown, unknown])).toEqual([])
  })

  it('a list of 3 to 8 ships at 46 to 50 points with legal pilots has no problems', () => {
    const list = [p('soontirfel'), p('howlrunner'), p('maulermithel'), p('isbjingoist'), p('academypilot'), p('academypilot')]
    expect(list.reduce((s, x) => s + x.points, 0)).toBe(47)
    expect(listProblems(list)).toEqual([])
  })

  it('names the ship count and points when they are out of range', () => {
    expect(listProblems([p('soontirfel'), p('howlrunner')])).toEqual([
      '3 to 8 ships: this list has 2.',
      "21 pts at today's costs: lists are 46–50.",
    ])
  })

  it("totals the list at today's costs, not the points it arrived with", () => {
    const list = [p('soontirfel'), p('howlrunner'), p('maulermithel'), p('isbjingoist'), p('academypilot'), p('academypilot')]
    const stale = list.map(x => ({ ...x, points: x.points + 1 }))
    expect(stale.reduce((s, x) => s + x.points, 0)).toBe(53)
    expect(listProblems(stale)).toEqual([])
    const cheap = list.map(x => ({ ...x, points: 1 }))
    cheap.push({ ...p('wampa'), points: 0 }, { ...p('isbjingoist'), points: 0 })
    expect(listProblems(cheap)).toEqual(["61 pts at today's costs: lists are 46–50."])
  })

  it('names a pilot the table does not know, by ship, and suggests the nearest one', () => {
    const typo = { name: 'bigsdarklighter', ship: 't65xwing', points: 10 }
    expect(listProblems([p('wedgeantilles'), p('lukeskywalker'), typo, p('dashrendar')])[0])
      .toBe('Ship 3: no pilot called bigsdarklighter. Did you mean Biggs Darklighter?')
  })

  it('suggests a pilot whose id carries a ship suffix the paste left off', () => {
    const bare = { name: 'dextiree', ship: 'btla4ywing', points: 9 }
    expect(listProblems([bare, p('lukeskywalker'), p('wedgeantilles')])[0])
      .toBe('Ship 1: no pilot called dextiree. Did you mean Dex Tiree (BoY)?')
  })

  it('names an unknown pilot with no suggestion when nothing is close', () => {
    const junk = { name: 'qqqqqqqqqqqq', ship: 'shipz', points: 16 }
    expect(listProblems([p('wedgeantilles'), junk, p('lukeskywalker')])[0]).toBe('Ship 2: no pilot called qqqqqqqqqqqq.')
  })

  // --- The builder's status line ---

  it('asks for more points under 46', () => {
    expect(saveStatus([p('soontirfel'), p('howlrunner'), p('maulermithel'), p('academypilot'), p('academypilot'), p('academypilot')]))
      .toEqual({ ready: false, message: '2 more points to save (46–50)' })
  })

  it('says how far over 50 a list is', () => {
    // 13 + 8 + 8 + 6 + 8 + 8 + 5 = 56
    const list = [p('soontirfel'), p('howlrunner'), p('maulermithel'), p('wampa'), p('isbjingoist'), p('isbjingoist'), p('academypilot')]
    expect(saveStatus(list).message).toBe('6 points over (46–50)')
  })

  it('asks for more ships under 3, before points', () => {
    expect(saveStatus([p('soontirfel')])).toEqual({ ready: false, message: 'Add at least 3 ships' })
  })

  it('a pilot problem blocks saving and is the message', () => {
    const list = [p('soontirfel'), p('soontirfel'), p('howlrunner'), p('maulermithel'), p('isbjingoist')]
    expect(saveStatus(list)).toEqual({ ready: false, message: 'Soontir Fel is unique: only one per list.' })
  })

  it('a legal list is ready to save', () => {
    const list = [p('soontirfel'), p('howlrunner'), p('maulermithel'), p('isbjingoist'), p('academypilot'), p('academypilot')]
    expect(saveStatus(list)).toEqual({ ready: true, message: 'Ready to save' })
  })

  // --- Pilots to choose from ---

  it("groups a faction's pilots by ship, cheapest first", () => {
    const ships = factionShips('galacticempire')
    expect(ships).toHaveLength(18)
    const tie = ships.find(s => s.ship === 'tielnfighter')!
    expect(tie.name).toBe('TIE/ln Fighter')
    const points = tie.pilots.map(id => xwaPilots[id].points)
    expect(points).toEqual([...points].sort((a, b) => a - b))
    expect(tie.pilots).toContain('howlrunner')
    expect(tie.pilots.every(id => xwaPilots[id].faction === 'galacticempire')).toBe(true)
  })

  it('re-prices known pilots at today\'s cost and leaves unknown ones as saved', () => {
    const stale = { name: 'howlrunner', ship: 'tielnfighter', points: 99 }
    const unknown = { name: 'notapilot', ship: 'tielnfighter', points: 7 }
    expect(atCurrentCost([stale, unknown])).toEqual([p('howlrunner'), unknown])
  })

  // --- A saved list against today's costs ---

  const kanan = p('kananjarrus')
  const miranda = p('mirandadoni')
  const lothal = p('lothalrebel')
  const sum = (...ps: XwingPilot[]) => ps.reduce((n, x) => n + x.points, 0)

  it('a list at today\'s costs is unchanged', () => {
    expect(pointsCheck([kanan, miranda, lothal])).toEqual({ changed: false, message: null, illegal: false })
  })

  it('a list whose costs moved gives its total now', () => {
    const now = sum(kanan, miranda, lothal)
    expect(pointsCheck([{ ...kanan, points: kanan.points - 1 }, miranda, lothal]))
      .toEqual({ changed: true, message: `Points changed · now ${now}`, illegal: false })
  })

  it('a list whose changes cancel out is still changed, at the same total', () => {
    const now = sum(kanan, miranda, lothal)
    expect(pointsCheck([{ ...kanan, points: kanan.points - 1 }, { ...miranda, points: miranda.points + 1 }, lothal]))
      .toEqual({ changed: true, message: `Points changed · still ${now}`, illegal: false })
  })

  it('a list now over 50, or under 46, says by how much', () => {
    const over = [{ ...kanan, points: kanan.points - 1 }, miranda, lothal, p('cavernangelszealot')]
    const now = sum(kanan, miranda, lothal, p('cavernangelszealot'))
    expect(pointsCheck(over)).toEqual({ changed: true, message: `Points changed · now ${now}, ${now - 50} over 50`, illegal: true })
    const low = sum(kanan, miranda)
    expect(pointsCheck([{ ...kanan, points: kanan.points + 1 }, miranda]))
      .toEqual({ changed: true, message: `Points changed · now ${low}, ${46 - low} under 46`, illegal: true })
  })

  it('a list over 50 at the costs it was saved with is still marked', () => {
    const list = [kanan, miranda, lothal, p('cavernangelszealot')]
    expect(pointsCheck(list)).toEqual({ changed: false, message: `${sum(...list) - 50} over 50`, illegal: true })
  })

  it('a pilot missing from the table keeps its saved points and flags nothing', () => {
    expect(pointsCheck([{ name: 'notapilot', ship: 'x', points: 2 }, kanan, miranda, lothal])).toEqual({ changed: false, message: null, illegal: false })
  })

  // --- Default name ---

  it('names a new list after its faction with the lowest unused number', () => {
    expect(defaultListName('galacticempire', [])).toBe('Galactic Empire list 1')
    expect(defaultListName('galacticempire', ['Galactic Empire list 1', 'Galactic Empire list 3', 'Other'])).toBe('Galactic Empire list 2')
  })

  // --- A list's faction, from its pilots ---

  it("takes a list's faction from its pilots", () => {
    expect(listFaction([p('jekporkins')])).toBe('rebelalliance')
    expect(listFaction([p('darthvader'), p('majorvynder')])).toBe('galacticempire')
  })

  it('skips pilots the card table does not know', () => {
    expect(listFaction([{ name: 'nosuchpilot', ship: 'nosuchship', points: 5 }, p('asajjventress')])).toBe('scumandvillainy')
  })

  it('has no faction with no pilots, or only unknown ones', () => {
    expect(listFaction([])).toBeUndefined()
    expect(listFaction([{ name: 'nosuchpilot', ship: 'nosuchship', points: 5 }])).toBeUndefined()
  })
})
