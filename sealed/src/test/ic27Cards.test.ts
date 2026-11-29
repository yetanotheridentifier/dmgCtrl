import { describe, it, expect } from 'vitest'
import { resolve } from '../engine/resolve'
import { effectiveCost, legalMoves } from '../engine/legalMoves'
import { unitHasKeyword } from '../engine/keywords'
import { defeatUnit, defeatUnits } from '../engine/combat'
import { addResource, discardCards, healBase, resourceTopOfDeck } from '../engine/effects'
import { effectiveHp, effectivePower } from '../engine/stats'
import { normaliseCard } from '../engine/cardDb'
import { initGame } from '../engine/initGame'
import { poolFor } from '../bench/setPools'
import { getCardDefinition } from '../engine/abilities'
import { IMPLEMENTED_EVENTS, IMPLEMENTED_LEADERS, IMPLEMENTED_UNITS } from '../data/implementedCards'
import '../engine/cardDefinitions' // side effect: registers card behaviours
import { state, player, unit as fixtureUnit, card, ready, CARDS } from './helpers/engineFixtures'
import { TOKEN_EXPERIENCE, TOKEN_SHIELD } from '../engine/tokenUpgrades'
import type { Action } from '../engine/actions'
import type { EngineCard, GameState, PendingChoice, PhaseEvents, UnitState } from '../engine/types'

/** IC27's own units and events that the engine's existing effects express. */
const POOL = poolFor(['IC27'])
const real = (id: string): EngineCard => {
  const number = id.split('_')[1]
  const row = POOL.find(c => String(c.Number).padStart(3, '0') === number)
  if (!row) throw new Error(`${id} is not in the IC27 fixture`)
  return { ...normaliseCard(row), id }
}
const BUILT = [
  'IC27_022', 'IC27_024', 'IC27_026', 'IC27_038', 'IC27_071', 'IC27_079', 'IC27_099', 'IC27_103', 'IC27_146', 'IC27_187', 'IC27_166', 'IC27_168',
  'IC27_013', 'IC27_023', 'IC27_034', 'IC27_037', 'IC27_039', 'IC27_062', 'IC27_067', 'IC27_081', 'IC27_083', 'IC27_101', 'IC27_116', 'IC27_124',
  'IC27_143', 'IC27_160', 'IC27_162',
  'IC27_014', 'IC27_031', 'IC27_040', 'IC27_056', 'IC27_076', 'IC27_109', 'IC27_110', 'IC27_115', 'IC27_117', 'IC27_163', 'IC27_165', 'IC27_179',
  'IC27_045', 'IC27_070', 'IC27_102', 'IC27_104', 'IC27_107', 'IC27_113', 'IC27_126', 'IC27_157',
  'IC27_029', 'IC27_068', 'IC27_077', 'IC27_084', 'IC27_119', 'IC27_144', 'IC27_155',
  'IC27_046', 'IC27_086', 'IC27_087', 'IC27_127', 'IC27_151',
  'IC27_057', 'IC27_060', 'IC27_120', 'IC27_122', 'IC27_158', 'IC27_167',
  'IC27_019', 'IC27_063', 'IC27_106',
  'IC27_035', 'IC27_042', 'IC27_066', 'IC27_123', 'IC27_159',
  'IC27_021', 'IC27_049', 'IC27_138', 'IC27_142',
  'IC27_043', 'IC27_078', 'IC27_145', 'IC27_149',
  'IC27_089', 'IC27_172',
  'IC27_148', 'IC27_147',
]
const LEADERS = ['IC27_001', 'IC27_002', 'IC27_003', 'IC27_004', 'IC27_005', 'IC27_006', 'IC27_007', 'IC27_008']
const src = (id: string, over: Partial<EngineCard> = {}) => card({ id, type: 'unit', arena: 'ground', cost: 2, power: 2, hp: 3, ...over })
const F: Record<string, EngineCard> = {
  ...CARDS,
  ...Object.fromEntries([...BUILT, ...LEADERS].map(id => [id, real(id)])),
  PLAIN: src('PLAIN'),
  TOUGH: src('TOUGH', { power: 1, hp: 9 }),
  IMP: src('IMP', { traits: ['IMPERIAL'] }),
  BIG: src('BIG', { cost: 6 }),
  SEP: src('SEP', { traits: ['SEPARATIST'] }),
  REP: src('REP', { traits: ['REPUBLIC'] }),
  REB: src('REB', { traits: ['REBEL'] }),
  FO: src('FO', { traits: ['FIRST ORDER'] }),
  HERO: src('HERO', { aspects: ['Heroism'] }),
  GUARD: src('GUARD', { keywords: [{ name: 'Sentinel' }] }),
  BRUTE: src('BRUTE', { power: 5, hp: 9 }),
  RES: src('RES', { traits: ['RESISTANCE'] }),
  WEAK: src('WEAK', { power: 1, hp: 1 }),
  VIL: src('VIL', { cost: 12, aspects: ['Villainy'] }),
  EV: card({ id: 'EV', type: 'event', cost: 1 }),
  HUGE: src('HUGE', { cost: 7, power: 7, hp: 7 }),
  VIL3: src('VIL3', { cost: 3, aspects: ['Villainy'] }),
  NIGHT3: src('NIGHT3', { cost: 3, aspects: ['Villainy'], traits: ['NIGHT'] }),
  SP: src('SP', { arena: 'space' }),
  UPG: card({ id: 'UPG', type: 'upgrade', cost: 1, power: 1, hp: 1 }),
  VADER: src('VADER', { name: 'Darth Vader', aspects: ['Aggression', 'Villainy'] }),
}
const unit = (instanceId: string, cardId: string, over: Partial<UnitState> = {}): UnitState => fixtureUnit(instanceId, cardId, { arena: 'ground', ...over })
type Side = Parameters<typeof player>[0]
const rich = (over: Side = {}) => player({ resources: ready(20), deck: ['PLAIN', 'PLAIN', 'PLAIN'], ...over })
const board = (mine: Side = {}, theirs: Side = {}, over: Partial<GameState> = {}) =>
  state({ cards: F, players: { player: rich(mine), opponent: rich(theirs) }, ...over })
const all = (s: GameState) => [...s.players.player.units, ...s.players.opponent.units]
const U = (s: GameState, id: string) => all(s).find(u => u.instanceId === id)
const choice = (s: GameState): PendingChoice => {
  expect(s.pendingChoices?.length ?? 0, 'a choice is raised').toBeGreaterThan(0)
  return s.pendingChoices![0]
}
type Extra = Partial<Extract<Action, { type: 'acceptChoice' }>>
const accept = (s: GameState, extra: Extra = {}) => resolve(s, { type: 'acceptChoice', choiceId: choice(s).id, ...extra })
const skip = (s: GameState) => resolve(s, { type: 'skipTrigger', choiceId: choice(s).id })
const noChoice = (s: GameState) => expect(s.pendingChoices ?? []).toHaveLength(0)
const declinable = (s: GameState) => legalMoves(s).some(m => m.type === 'skipTrigger')
const unitOffers = (s: GameState) =>
  [...new Set(legalMoves(s).flatMap(m => (m.type === 'acceptChoice' && m.targetInstanceId ? [m.targetInstanceId] : [])))].sort()
const play = (s: GameState, cardId: string): GameState => {
  const handIndex = s.players.player.hand.indexOf(cardId)
  return resolve(s, F[cardId].type === 'event' ? { type: 'playEvent', handIndex } : { type: 'playUnit', handIndex })
}
const attackUnit = (s: GameState, attackerId: string, target: string) => resolve(s, { type: 'attack', attackerId, target: { kind: 'unit', instanceId: target } })
const attackBase = (s: GameState, attackerId: string) => resolve(s, { type: 'attack', attackerId, target: { kind: 'base' } })
const baseDamage = (s: GameState) => s.players.opponent.base.damage
const readyResources = (s: GameState) => s.players.player.resources.filter(r => !r.exhausted).length
const tokensOn = (s: GameState, id: string, token: string) => U(s, id)!.upgrades.filter(u => u.cardId === token).length
const phaseEvents = (over: Partial<PhaseEvents>): PhaseEvents => ({
  enteredPlay: { player: [], opponent: [] }, defeated: { player: [], opponent: [] }, basesAttacked: [], basesDamaged: [],
  upgradesDefeated: [], damagedUnits: [], leftPlay: { player: [], opponent: [] }, leaderLeftPlay: [], played: { player: [], opponent: [] }, ...over,
})

describe('registration', () => {
  it('registers each card and lists it as built', () => {
    const built = [...IMPLEMENTED_UNITS, ...IMPLEMENTED_EVENTS]
    for (const id of BUILT) {
      expect(getCardDefinition(id), id).toBeTruthy()
      expect(built.some(c => c.id === id), id).toBe(true)
    }
  })
})

describe('IC27_022 Moff Gideon: costs 2 less if a friendly unit was defeated this phase', () => {
  it('costs 2 less after a friendly defeat, and not after an enemy one', () => {
    const full = effectiveCost(board(), 'player', F.IC27_022)
    const after = (defeated: PhaseEvents['defeated']) => effectiveCost(board({}, {}, { phaseEvents: phaseEvents({ defeated }) }), 'player', F.IC27_022)
    expect(after({ player: ['PLAIN'], opponent: [] })).toBe(full - 2)
    expect(after({ player: [], opponent: ['PLAIN'] })).toBe(full)
  })
})

describe('IC27_024 Grand Admiral Thrawn: When Played/On Attack/When Defeated, may give an Experience token and Sentinel for the phase to another friendly unit', () => {
  const given = (s: GameState, id: string) => {
    expect(unitOffers(s)).toEqual([id])
    expect(declinable(s)).toBe(true)
    const done = accept(s, { targetInstanceId: id })
    expect(tokensOn(done, id, TOKEN_EXPERIENCE)).toBe(1)
    expect(unitHasKeyword(done, U(done, id)!, 'Sentinel')).toBe(true)
    return done
  }

  it('When Played: offers another friendly unit only, and may be declined', () => {
    const s = play(board({ hand: ['IC27_024'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'IC27_024')
    given(s, 'f')
    expect(tokensOn(skip(s), 'f', TOKEN_EXPERIENCE)).toBe(0)
  })

  it('On Attack and When Defeated do the same', () => {
    given(attackBase(board({ units: [unit('t', 'IC27_024'), unit('f', 'PLAIN')] }), 't'), 'f')
    given(defeatUnit(board({ units: [unit('t', 'IC27_024'), unit('f', 'PLAIN')] }), 't'), 'f')
  })

  it('the Sentinel lasts for the phase only', () => {
    const done = given(attackBase(board({ units: [unit('t', 'IC27_024'), unit('f', 'PLAIN')] }), 't'), 'f')
    const regroup = resolve(resolve(done, { type: 'pass' }), { type: 'pass' })
    expect(unitHasKeyword(regroup, U(regroup, 'f')!, 'Sentinel')).toBe(false)
  })
})

describe('IC27_071 Avar Kriss: Raid 1, and Raid 1 more for each other friendly unit', () => {
  it('deals 1 alone, and 1 more for each other friendly unit', () => {
    expect(baseDamage(attackBase(board({ units: [unit('a', 'IC27_071')] }), 'a'))).toBe(1)
    expect(baseDamage(attackBase(board({ units: [unit('a', 'IC27_071'), unit('f', 'PLAIN'), unit('g', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'a'))).toBe(3)
  })
})

describe('IC27_079 Qui-Gon Jinn: When Played, another friendly unit gets +2/+2 for the phase', () => {
  it('offers another friendly unit only, and is not optional', () => {
    const s = play(board({ hand: ['IC27_079'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'IC27_079')
    expect(unitOffers(s)).toEqual(['f'])
    expect(declinable(s)).toBe(false)
    const done = accept(s, { targetInstanceId: 'f' })
    expect([effectivePower(done, U(done, 'f')!), effectiveHp(done, U(done, 'f')!)]).toEqual([4, 5])
  })
})

describe('IC27_099 Eighth Brother: When Defeated, may ready an Imperial unit', () => {
  it('offers an exhausted Imperial unit on either side, and may be declined', () => {
    const s = defeatUnit(board({ units: [unit('b', 'IC27_099'), unit('i', 'IMP', { exhausted: true }), unit('p', 'PLAIN', { exhausted: true })] }, { units: [unit('ei', 'IMP', { exhausted: true })] }), 'b')
    expect(unitOffers(s)).toEqual(['ei', 'i'])
    expect(declinable(s)).toBe(true)
    expect(U(accept(s, { targetInstanceId: 'i' }), 'i')!.exhausted).toBe(false)
  })
})

describe('IC27_103 Grand Inquisitor: Raid 3 and Saboteur while damaged', () => {
  it('has neither undamaged, and both once damaged', () => {
    const fresh = board({ units: [unit('g', 'IC27_103')] })
    expect(unitHasKeyword(fresh, U(fresh, 'g')!, 'Saboteur')).toBe(false)
    expect(baseDamage(attackBase(fresh, 'g'))).toBe(3)
    const hurt = board({ units: [unit('g', 'IC27_103', { damage: 1 })] })
    expect(unitHasKeyword(hurt, U(hurt, 'g')!, 'Saboteur')).toBe(true)
    expect(baseDamage(attackBase(hurt, 'g'))).toBe(6)
  })
})

describe('IC27_146 Boba Fett: When Attack Ends, if the defender was defeated, ready 2 resources', () => {
  const spent = () => ready(20).map((r, i) => (i < 5 ? { ...r, exhausted: true } : r))
  it('readies 2 when the defender is defeated, and none when it survives', () => {
    expect(readyResources(attackUnit(board({ units: [unit('b', 'IC27_146')], resources: spent() }, { units: [unit('e', 'PLAIN')] }), 'b', 'e'))).toBe(17)
    expect(readyResources(attackUnit(board({ units: [unit('b', 'IC27_146')], resources: spent() }, { units: [unit('e', 'TOUGH')] }), 'b', 'e'))).toBe(15)
  })
})

describe('IC27_187 Jar Jar Binks: On Attack, discard a card from your deck; +4/+0 for the attack if it costs 6 or more', () => {
  it('gets +4/+0 for a card costing 6, and nothing for a cheaper one', () => {
    const big = attackBase(board({ units: [unit('j', 'IC27_187')], deck: ['BIG', 'PLAIN'] }), 'j')
    expect(big.players.player.discard).toContain('BIG')
    expect(baseDamage(big)).toBe(5)
    expect(baseDamage(attackBase(board({ units: [unit('j', 'IC27_187')], deck: ['PLAIN', 'BIG'] }), 'j'))).toBe(1)
  })
})

describe("IC27_166 I've Got A Bad Feeling: return a non-leader unit to its owner's hand, then give a Shield token to a friendly unit", () => {
  it('returns any non-leader unit, then shields a friendly one', () => {
    const s = play(board({ hand: ['IC27_166'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN'), unit('el', 'TOUGH', { isLeader: true })] }), 'IC27_166')
    expect(unitOffers(s)).toEqual(['e', 'f'])
    const returned = accept(s, { targetInstanceId: 'e' })
    expect(returned.players.opponent.hand).toEqual(['PLAIN'])
    expect(choice(returned)).toMatchObject({ kind: 'mayGiveTokens', token: TOKEN_SHIELD })
    expect(unitOffers(returned)).toEqual(['f'])
    const done = accept(returned, { targetInstanceId: 'f' })
    expect(tokensOn(done, 'f', TOKEN_SHIELD)).toBe(1)
    noChoice(done)
  })
})

describe("IC27_168 Cunning Ploy: look at an opponent's hand and may discard from it, exhaust an enemy unit, then may attack with +3/+0", () => {
  const s = () => play(board({ hand: ['IC27_168'], units: [unit('f', 'PLAIN')] }, { hand: ['PLAIN', 'TOUGH'], deck: ['IMP'], units: [unit('e', 'TOUGH')] }), 'IC27_168')

  it('runs the three parts in order', () => {
    let p = s()
    expect(choice(p)).toMatchObject({ kind: 'lookAtHand', mayDiscard: true, thenDraw: true })
    p = accept(p, { handIndex: 0 })
    expect(p.players.opponent.hand).toEqual(['TOUGH', 'IMP'])
    expect(unitOffers(p)).toEqual(['e'])
    expect(declinable(p)).toBe(false)
    p = accept(p, { targetInstanceId: 'e' })
    expect(U(p, 'e')!.exhausted).toBe(true)
    expect(choice(p).kind).toBe('mayAttackAnyUnit')
    expect(declinable(p)).toBe(true)
    const done = resolve(p, { type: 'attack', attackerId: 'f', choiceId: choice(p).id, target: { kind: 'base' } })
    expect(baseDamage(done)).toBe(5)
  })

  it('a declined discard still exhausts and offers the attack', () => {
    const p = skip(s())
    expect(p.players.opponent.hand).toEqual(['PLAIN', 'TOUGH'])
    expect(unitOffers(p)).toEqual(['e'])
    expect(choice(accept(p, { targetInstanceId: 'e' })).kind).toBe('mayAttackAnyUnit')
  })
})

// ── Leaders, both sides ─────────────────────────────────────────────────────────────────────────────
const front = (id: string, mine: Side = {}, theirs: Side = {}) =>
  board({ leader: { cardId: id, deployed: false, epicActionUsed: false, exhausted: false }, ...mine }, theirs)
const back = (id: string, mine: Side = {}, theirs: Side = {}) =>
  board({ leader: { cardId: id, deployed: true, epicActionUsed: true, exhausted: false }, ...mine, units: [unit('L', id, { isLeader: true }), ...(mine.units ?? [])] }, theirs)
const usable = (s: GameState) => legalMoves(s).some(m => m.type === 'useLeaderAbility')
const use = (s: GameState) => {
  expect(usable(s), 'the leader action is offered').toBe(true)
  return resolve(s, { type: 'useLeaderAbility', index: 0 })
}
const handOffers = (s: GameState) => legalMoves(s).flatMap(m => (m.type === 'acceptChoice' && m.handIndex !== undefined ? [m.handIndex] : [])).sort()
const ownBase = (s: GameState) => s.players.player.base.damage

describe('IC27 leaders: registered on both sides and listed as built', () => {
  it.each(LEADERS)('%s', id => {
    expect(getCardDefinition(id)?.leaderAbilities, id).toBeTruthy()
    expect(IMPLEMENTED_LEADERS.find(l => l.id === id)).toMatchObject({ front: true, back: true })
  })
})

describe('IC27_001 Darth Vader: defeat a friendly unit to draw a card and heal 2 from your base; attacking, he may defeat another to do it again', () => {
  it('front: is not offered without a friendly unit to defeat', () => {
    expect(usable(front('IC27_001'))).toBe(false)
  })

  it('front: pays 1, defeats a friendly unit of your choice, draws a card and heals 2 from your base', () => {
    const s = use(front('IC27_001', { units: [unit('f', 'PLAIN'), unit('g', 'TOUGH')], deck: ['IMP'], base: { ...player().base, damage: 3 } }, { units: [unit('e', 'PLAIN')] }))
    expect(unitOffers(s)).toEqual(['f', 'g'])
    expect(declinable(s)).toBe(false)
    const done = accept(s, { targetInstanceId: 'f' })
    expect(U(done, 'f')).toBeUndefined()
    expect(done.players.player.hand).toEqual(['IMP'])
    expect(ownBase(done)).toBe(1)
    expect(readyResources(done)).toBe(19)
    expect(done.players.player.leader.exhausted).toBe(true)
  })

  it('back: On Attack, may defeat another friendly unit to draw and heal 2; declined, nothing happens', () => {
    const s = attackBase(back('IC27_001', { units: [unit('f', 'PLAIN')], deck: ['IMP'], base: { ...player().base, damage: 3 } }), 'L')
    expect(unitOffers(s)).toEqual(['f'])
    expect(declinable(s)).toBe(true)
    const done = accept(s, { targetInstanceId: 'f' })
    expect(U(done, 'f')).toBeUndefined()
    expect([done.players.player.hand, ownBase(done)]).toEqual([['IMP'], 1])
    const declined = skip(s)
    expect(U(declined, 'f')).toBeDefined()
    expect([declined.players.player.hand, ownBase(declined)]).toEqual([[], 3])
  })
})

describe('IC27_008 Princess Leia: draw a card, then put a card from your hand on the top or bottom of your deck, as her action and On Attack', () => {
  /** Draws, then offers every hand card and both ends of the deck. */
  const placed = (s: GameState) => {
    expect(s.players.player.hand).toEqual(['TOUGH', 'PLAIN'])
    expect(handOffers(s)).toEqual([0, 1])
    const picked = accept(s, { handIndex: 0 })
    expect(choice(picked).kind).toBe('mayPayThen')
    expect(declinable(picked)).toBe(true)
    expect(legalMoves(picked).some(m => m.type === 'acceptChoice')).toBe(true)
    expect(accept(picked).players.player).toMatchObject({ hand: ['PLAIN'], deck: ['TOUGH', 'IMP'] })
    expect(skip(picked).players.player).toMatchObject({ hand: ['PLAIN'], deck: ['IMP', 'TOUGH'] })
  }

  it('front: pays 1 and exhausts', () => {
    const s = use(front('IC27_008', { hand: ['TOUGH'], deck: ['PLAIN', 'IMP'] }))
    expect(readyResources(s)).toBe(19)
    expect(s.players.player.leader.exhausted).toBe(true)
    placed(s)
  })

  it('back: On Attack', () => {
    placed(attackBase(back('IC27_008', { hand: ['TOUGH'], deck: ['PLAIN', 'IMP'] }), 'L'))
  })
})

const deploy = (s: GameState) => resolve(s, { type: 'deployLeader' })

describe('IC27_002 Rey: an Experience token to a damaged unit, as her action and On Attack', () => {
  it('front: not offered with no damaged unit; pays 1 and offers damaged units on either side, not optional', () => {
    expect(usable(front('IC27_002', { units: [unit('f', 'PLAIN')] }))).toBe(false)
    const s = use(front('IC27_002', { units: [unit('f', 'PLAIN', { damage: 1 }), unit('p', 'PLAIN')] }, { units: [unit('e', 'PLAIN', { damage: 1 })] }))
    expect([readyResources(s), s.players.player.leader.exhausted]).toEqual([19, true])
    expect(unitOffers(s)).toEqual(['e', 'f'])
    expect(declinable(s)).toBe(false)
    expect(tokensOn(accept(s, { targetInstanceId: 'f' }), 'f', TOKEN_EXPERIENCE)).toBe(1)
  })

  it('back: On Attack, may give one to a damaged unit', () => {
    const s = attackBase(back('IC27_002', { units: [unit('f', 'PLAIN', { damage: 1 }), unit('p', 'PLAIN')] }), 'L')
    expect(unitOffers(s)).toEqual(['f'])
    expect(declinable(s)).toBe(true)
  })
})

describe('IC27_003 Kylo Ren: discard a card to give an Experience token to a unit; deployed, may return a unit from your discard pile', () => {
  it('front: not offered with an empty hand; discards the picked card, then gives the token to any unit', () => {
    expect(usable(front('IC27_003', { units: [unit('f', 'PLAIN')] }))).toBe(false)
    const s = use(front('IC27_003', { hand: ['TOUGH', 'BIG'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }))
    expect(readyResources(s)).toBe(20)
    expect(s.players.player.leader.exhausted).toBe(true)
    const discarded = accept(s, { handIndex: 1 })
    expect([discarded.players.player.hand, discarded.players.player.discard]).toEqual([['TOUGH'], ['BIG']])
    expect(unitOffers(discarded)).toEqual(['e', 'f'])
    expect(tokensOn(accept(discarded, { targetInstanceId: 'e' }), 'e', TOKEN_EXPERIENCE)).toBe(1)
  })

  it('back: When Deployed, may return a unit card from your discard pile to your hand', () => {
    const s = deploy(front('IC27_003', { discard: ['TOUGH', 'IC27_166'] }))
    expect(choice(s)).toMatchObject({ kind: 'selectFromDiscard', candidates: ['TOUGH'] })
    expect(declinable(s)).toBe(true)
  })
})

describe('IC27_004 Mace Windu: attack with a unit that gains Restore 2 for the attack; deployed, Restore 2 and resource the top card', () => {
  it('front: pays 1, and the attacker heals 2 from your base', () => {
    const s = use(front('IC27_004', { units: [unit('f', 'PLAIN')], base: { ...player().base, damage: 5 } }))
    expect(readyResources(s)).toBe(19)
    const attacked = resolve(s, { type: 'attack', attackerId: 'f', choiceId: choice(s).id, target: { kind: 'base' } })
    expect([ownBase(attacked), baseDamage(attacked)]).toEqual([3, 2])
    expect(has(attacked, 'f', 'Restore')).toBe(false)
  })

  it('back: Restore 2, and When Deployed resources the top card of the deck, exhausted', () => {
    const s = deploy(front('IC27_004', { deck: ['IMP', 'PLAIN'] }))
    expect(s.players.player.resources).toHaveLength(21)
    expect(s.players.player.resources.at(-1)).toMatchObject({ cardId: 'IMP', exhausted: true })
    expect(has(s, s.players.player.units[0].instanceId, 'Restore')).toBe(true)
  })
})

describe('IC27_005 Darth Maul: 1 damage to a unit, as his action and (optionally) On Attack', () => {
  it('front: pays 1 and deals 1 to a unit on either side, not optional', () => {
    const s = use(front('IC27_005', { units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }))
    expect(choice(s)).toMatchObject({ kind: 'selectDamageTarget', amount: 1, baseTargets: [] })
    expect(unitOffers(s)).toEqual(['e', 'f'])
    expect(declinable(s)).toBe(false)
    expect(U(accept(s, { targetInstanceId: 'e' }), 'e')!.damage).toBe(1)
  })

  it('back: On Attack, may deal 1 to a unit', () => {
    const s = attackBase(back('IC27_005', {}, { units: [unit('e', 'PLAIN')] }), 'L')
    expect(choice(s)).toMatchObject({ kind: 'selectDamageTarget', amount: 1 })
    expect(declinable(s)).toBe(true)
  })
})

describe('IC27_006 Luke Skywalker: 2 more cards in the starting hand; deployed, Overwhelm and may discard for +2/+0', () => {
  it('front: his controller starts with 8 cards, the other player 6', () => {
    const deckOf = (leader: string) => ({ name: leader, leader, base: 'TST_B', cards: [{ id: 'PLAIN', count: 30 }] })
    const s = initGame(deckOf('IC27_006'), deckOf('TST_L'), F, { firstPlayer: 'player', shuffle: <T,>(a: T[]) => a })
    expect([s.players.player.hand.length, s.players.player.deck.length, s.players.opponent.hand.length]).toEqual([8, 22, 6])
  })

  it('back: Overwhelm, and On Attack may discard a card for +2/+0', () => {
    const s = attackBase(back('IC27_006', { hand: ['PLAIN'] }), 'L')
    expect(has(s, 'L', 'Overwhelm')).toBe(true)
    expect(declinable(s)).toBe(true)
    const done = resolve(accept(s, { handIndex: 0 }), { type: 'pass' })
    expect(baseDamage(done)).toBe(6)
  })
})

describe('IC27_007 Asajj Ventress: attack with a unit, and ready a resource if it survived; deployed, Saboteur and ready a resource On Attack', () => {
  const spent = () => ready(20).map((r, i) => (i < 5 ? { ...r, exhausted: true } : r))
  const attackWith = (s: GameState, attacker: string, target: string) =>
    resolve(s, { type: 'attack', attackerId: attacker, choiceId: choice(s).id, target: { kind: 'unit', instanceId: target } })

  it('front: readies a resource after an attacker that survives, and none after one that is defeated', () => {
    const survives = use(front('IC27_007', { units: [unit('t', 'TOUGH')], resources: spent() }, { units: [unit('e', 'PLAIN')] }))
    expect(readyResources(attackWith(survives, 't', 'e'))).toBe(16)
    const dies = use(front('IC27_007', { units: [unit('p', 'PLAIN')], resources: spent() }, { units: [unit('e', 'BRUTE')] }))
    const after = attackWith(dies, 'p', 'e')
    expect(U(after, 'p')).toBeUndefined()
    expect(readyResources(after)).toBe(15)
  })

  it('back: Saboteur, and On Attack readies a resource', () => {
    const s = back('IC27_007', { resources: spent() })
    expect(has(s, 'L', 'Saboteur')).toBe(true)
    expect(readyResources(attackBase(s, 'L'))).toBe(16)
  })
})

// ── The two cards that each needed an engine hook ───────────────────────────────────────────────────

describe('IC27_026 Darth Sidious: Restore 3; when you heal damage from your base, deal that much damage to an enemy unit', () => {
  const damaged = (damage: number): Side => ({ base: { ...player().base, damage }, units: [unit('sid', 'IC27_026')] })
  const enemies = { units: [unit('e', 'TOUGH'), unit('f', 'TOUGH')] }

  it('his own Restore heals first, then the trigger deals that much to an enemy unit, both before combat damage', () => {
    const s = attackBase(board(damaged(5), enemies), 'sid')
    // Restore has healed; the trigger waits on its target; combat damage has not been dealt.
    expect(ownBase(s)).toBe(2)
    expect(choice(s)).toMatchObject({ kind: 'selectDamageTarget', amount: 3, unitTargets: ['e', 'f'], baseTargets: [] })
    expect(declinable(s)).toBe(false)
    expect(baseDamage(s)).toBe(0)
    const done = accept(s, { targetInstanceId: 'e' })
    expect([U(done, 'e')!.damage, U(done, 'f')!.damage, baseDamage(done)]).toEqual([3, 0, 5])
  })

  it('fires for a heal you cause, with the amount actually healed', () => {
    expect(choice(healBase(board(damaged(2), enemies), 'player', 5))).toMatchObject({ kind: 'selectDamageTarget', amount: 2 })
    expect(choice(healBase(board(damaged(2), enemies), 'player', 5, 'player'))).toMatchObject({ kind: 'selectDamageTarget', amount: 2 })
  })

  it("does not fire when an opponent's ability heals your base, though the base is healed", () => {
    const s = healBase(board(damaged(4), enemies), 'player', 3, 'opponent')
    noChoice(s)
    expect(ownBase(s)).toBe(1)
  })

  it("an opponent's Wartime Refugee healing your base does not trigger him", () => {
    const refugee = getCardDefinition('TS26_43')!.abilities!.find(a => a.trigger === 'onAttack')!
    const s = refugee.effect(board(damaged(4), enemies), { owner: 'opponent', sourceInstanceId: 'w' } as Parameters<typeof refugee.effect>[1])
    noChoice(s)
    expect(ownBase(s)).toBe(3)
  })

  it("does not fire when nothing is healed, for the opponent's base, or with no enemy unit", () => {
    noChoice(healBase(board(damaged(0), enemies), 'player', 3))
    noChoice(healBase(board(damaged(2), { ...enemies, base: { ...player().base, damage: 4 } }), 'opponent', 3))
    const alone = healBase(board(damaged(4)), 'player', 3)
    noChoice(alone)
    expect(ownBase(alone)).toBe(1)
  })
})

describe('IC27_038 Admiral Holdo: draw 1 more card during the regroup phase', () => {
  const deck = ['PLAIN', 'PLAIN', 'PLAIN', 'PLAIN']
  const toRegroup = (mine: Side, theirs: Side = {}, over: Partial<GameState> = {}) =>
    resolve(board({ deck, ...mine }, { deck, ...theirs }, { consecutivePasses: 1, ...over }), { type: 'pass' })
  const handSizes = (s: GameState) => [s.players.player.hand.length, s.players.opponent.hand.length]

  it('her controller draws 3 at regroup, the other player 2', () => {
    expect(handSizes(toRegroup({ units: [unit('h', 'IC27_038')] }))).toEqual([3, 2])
    expect(handSizes(toRegroup({}, { units: [unit('h', 'IC27_038')] }))).toEqual([2, 3])
  })

  it('a deck one card short of the larger draw costs 3 base damage', () => {
    const s = toRegroup({ units: [unit('h', 'IC27_038')], deck: ['PLAIN', 'PLAIN'] })
    expect([s.players.player.hand.length, ownBase(s)]).toEqual([2, 3])
  })

  it("the search's simulated regroup draws the extra card too", () => {
    const s = toRegroup({ units: [unit('h', 'IC27_038')] }, {}, { simulatedRegroup: true })
    expect(handSizes(s)).toEqual([3, 2])
  })
})

const has = (s: GameState, id: string, keyword: string) => unitHasKeyword(s, U(s, id)!, keyword)
const stats = (s: GameState, id: string) => [effectivePower(s, U(s, id)!), effectiveHp(s, U(s, id)!)]

describe('IC27 auras: each other friendly unit of a kind gets or gains something', () => {
  it('IC27_013 Nute Gunray: another friendly Separatist gains Restore 1; he does not, nor an enemy Separatist', () => {
    const s = board({ units: [unit('n', 'IC27_013'), unit('f', 'SEP'), unit('p', 'PLAIN')] }, { units: [unit('e', 'SEP')] })
    expect([has(s, 'f', 'Restore'), has(s, 'n', 'Restore'), has(s, 'p', 'Restore'), has(s, 'e', 'Restore')]).toEqual([true, false, false, false])
  })

  it('IC27_023 Grand Moff Tarkin: each friendly unit with Sentinel gets +1/+1', () => {
    const s = board({ units: [unit('t', 'IC27_023'), unit('g', 'GUARD'), unit('p', 'PLAIN')] }, { units: [unit('e', 'GUARD')] })
    expect([stats(s, 'g'), stats(s, 'p'), stats(s, 'e')]).toEqual([[3, 4], [2, 3], [2, 3]])
  })

  it("IC27_034 Obi-Wan's Interceptor: other friendly Republic units get +0/+1", () => {
    const s = board({ units: [unit('o', 'IC27_034'), unit('r', 'REP'), unit('p', 'PLAIN')] }, { units: [unit('e', 'REP')] })
    expect([stats(s, 'r'), stats(s, 'p'), stats(s, 'e'), stats(s, 'o')]).toEqual([[2, 4], [2, 3], [2, 3], [2, 3]])
  })

  it('IC27_067 Darth Vader: each other friendly unit gains Ambush, and a unit played with him in play may attack', () => {
    const s = board({ units: [unit('v', 'IC27_067'), unit('p', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] })
    expect([has(s, 'p', 'Ambush'), has(s, 'e', 'Ambush')]).toEqual([true, false])
    const played = play(board({ hand: ['PLAIN'], units: [unit('v', 'IC27_067')] }, { units: [unit('e', 'PLAIN')] }), 'PLAIN')
    expect(declinable(played)).toBe(true)
    noChoice(play(board({ hand: ['PLAIN'] }, { units: [unit('e', 'PLAIN')] }), 'PLAIN'))
  })

  it('IC27_083 Padmé Amidala: other friendly Heroism units get +3/+3', () => {
    const s = board({ units: [unit('a', 'IC27_083'), unit('h', 'HERO'), unit('p', 'PLAIN')] }, { units: [unit('e', 'HERO')] })
    expect([stats(s, 'h'), stats(s, 'p'), stats(s, 'e'), stats(s, 'a')]).toEqual([[5, 6], [2, 3], [2, 3], [5, 7]])
  })

  it('IC27_101 General Hux: other friendly First Order units get +1/+0 and gain Overwhelm', () => {
    const s = board({ units: [unit('x', 'IC27_101'), unit('f', 'FO'), unit('p', 'PLAIN')] }, { units: [unit('e', 'FO')] })
    expect([stats(s, 'f'), stats(s, 'x'), stats(s, 'p')]).toEqual([[3, 3], [3, 4], [2, 3]])
    expect([has(s, 'f', 'Overwhelm'), has(s, 'x', 'Overwhelm'), has(s, 'p', 'Overwhelm'), has(s, 'e', 'Overwhelm')]).toEqual([true, true, false, false])
  })

  it('IC27_160 Tantive IV: other friendly Rebel units gain Raid 2 and Saboteur; it has neither itself', () => {
    const s = board({ units: [unit('t', 'IC27_160'), unit('r', 'REB')] })
    expect([has(s, 'r', 'Saboteur'), has(s, 't', 'Saboteur'), has(s, 't', 'Raid')]).toEqual([true, false, false])
    expect(baseDamage(attackBase(s, 'r'))).toBe(4)
  })
})

describe('IC27 units with a condition on themselves', () => {
  it('IC27_037 Finn: Sentinel, and Restore 2 only while upgraded', () => {
    const bare = board({ units: [unit('f', 'IC27_037')] })
    expect([has(bare, 'f', 'Sentinel'), has(bare, 'f', 'Restore')]).toEqual([true, false])
    const shielded = board({ units: [unit('f', 'IC27_037', { upgrades: [{ cardId: TOKEN_SHIELD, owner: 'player' }] })] })
    expect(has(shielded, 'f', 'Restore')).toBe(true)
  })

  it('IC27_162 Chewbacca: Sentinel, and +4/+0 while damaged', () => {
    const fresh = board({ units: [unit('c', 'IC27_162')] })
    expect([has(fresh, 'c', 'Sentinel'), effectivePower(fresh, U(fresh, 'c')!)]).toEqual([true, 4])
    const hurt = board({ units: [unit('c', 'IC27_162', { damage: 1 })] })
    expect(effectivePower(hurt, U(hurt, 'c')!)).toBe(8)
  })
})

describe('IC27 units with a When Played, On Attack or When Defeated ability', () => {
  it('IC27_039 Ahsoka Tano: When Played, may defeat a unit that costs 3 or less, on either side', () => {
    const s = play(board({ hand: ['IC27_039'], units: [unit('f', 'PLAIN'), unit('b', 'BIG')] }, { units: [unit('e', 'PLAIN')] }), 'IC27_039')
    expect(unitOffers(s)).toEqual(['e', 'f'])
    expect(declinable(s)).toBe(true)
    expect(U(accept(s, { targetInstanceId: 'e' }), 'e')).toBeUndefined()
  })

  it('IC27_062 Admiral Motti: On Attack, an Experience token to each other friendly Imperial unit', () => {
    const s = attackBase(board({ units: [unit('m', 'IC27_062'), unit('i', 'IMP'), unit('p', 'PLAIN')] }, { units: [unit('e', 'IMP')] }), 'm')
    expect(['i', 'm', 'p', 'e'].map(id => tokensOn(s, id, TOKEN_EXPERIENCE))).toEqual([1, 0, 0, 0])
  })

  it('IC27_081 Mace Windu: On Attack, an Experience token to himself', () => {
    expect(tokensOn(attackBase(board({ units: [unit('m', 'IC27_081')] }), 'm'), 'm', TOKEN_EXPERIENCE)).toBe(1)
  })

  it('IC27_116 Black One: draws a card when played and when defeated', () => {
    expect(play(board({ hand: ['IC27_116'] }), 'IC27_116').players.player.hand).toHaveLength(1)
    expect(defeatUnit(board({ units: [unit('b', 'IC27_116')] }), 'b').players.player.hand).toHaveLength(1)
  })

  it('IC27_124 K-2SO: When Defeated, 5 damage to each enemy unit and the enemy base, none to friendly units', () => {
    const s = defeatUnit(board({ units: [unit('k', 'IC27_124'), unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN'), unit('t', 'TOUGH')] }), 'k')
    expect([U(s, 'e'), U(s, 't')!.damage, U(s, 'f')!.damage, baseDamage(s)]).toEqual([undefined, 5, 0, 5])
  })

  it('IC27_143 Wat Tambor: Sentinel, and When Played, may attack with a unit', () => {
    const s = play(board({ hand: ['IC27_143'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'IC27_143')
    expect(choice(s).kind).toBe('mayAttackAnyUnit')
    expect(declinable(s)).toBe(true)
    const wat = s.players.player.units.find(u => u.cardId === 'IC27_143')!
    expect(unitHasKeyword(s, wat, 'Sentinel')).toBe(true)
  })
})

const played = (s: GameState, cardId: string) => s.players.player.units.find(u => u.cardId === cardId)!

describe('IC27 units: When Played', () => {
  it('IC27_109 Supreme Leader Snoke: 4 damage to each other unit, and a card for each friendly unit defeated', () => {
    const s = play(board({ hand: ['IC27_109'], units: [unit('w', 'WEAK'), unit('p', 'PLAIN'), unit('t', 'TOUGH')] }, { units: [unit('e', 'WEAK')] }), 'IC27_109')
    expect([U(s, 'w'), U(s, 'p'), U(s, 'e'), U(s, 't')!.damage, played(s, 'IC27_109').damage]).toEqual([undefined, undefined, undefined, 4, 0])
    expect(s.players.player.hand).toHaveLength(2)
    expect(has(s, played(s, 'IC27_109').instanceId, 'Overwhelm')).toBe(true)
  })

  it("IC27_110 Supremacy: damage to the chosen base equal to half its remaining HP, rounded down", () => {
    const s = play(board({ hand: ['IC27_110'], base: { ...player().base, damage: 3 } }, { base: { ...player().base, damage: 9 } }), 'IC27_110')
    expect(choice(s).kind).toBe('choosePlayerThen')
    expect(declinable(s)).toBe(false)
    expect(baseDamage(accept(s, { optionIndex: 0 }))).toBe(9 + 10)
    expect(ownBase(accept(s, { optionIndex: 1 }))).toBe(3 + 13)
  })

  it('IC27_163 Bo-Katan Kryze: Shielded, and each enemy unit gets -7/-0 for the phase', () => {
    const s = play(board({ hand: ['IC27_163'], units: [unit('f', 'BRUTE')] }, { units: [unit('e', 'BRUTE')] }), 'IC27_163')
    expect([effectivePower(s, U(s, 'e')!), effectivePower(s, U(s, 'f')!)]).toEqual([0, 5])
    expect(tokensOn(s, played(s, 'IC27_163').instanceId, TOKEN_SHIELD)).toBe(1)
  })

  it("IC27_165 Luke Skywalker: may put an enemy non-leader unit on the bottom of its owner's deck, and its owner draws 2", () => {
    const s = play(board({ hand: ['IC27_165'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'TOUGH')] }), 'IC27_165')
    expect(unitOffers(s)).toEqual(['e'])
    expect(declinable(s)).toBe(true)
    const done = accept(s, { targetInstanceId: 'e' })
    expect(U(done, 'e')).toBeUndefined()
    expect(done.players.opponent.deck.at(-1)).toBe('TOUGH')
    expect([done.players.opponent.hand.length, done.players.player.hand.length]).toEqual([2, 0])
  })
})

describe('IC27 units: On Attack', () => {
  it('IC27_014 Dryden Vos: may deal 1 to a friendly unit, and an Experience token to it if it survives', () => {
    const s = attackBase(board({ units: [unit('d', 'IC27_014'), unit('p', 'PLAIN'), unit('w', 'WEAK')] }, { units: [unit('e', 'PLAIN')] }), 'd')
    expect(unitOffers(s)).toEqual(['d', 'p', 'w'])
    expect(declinable(s)).toBe(true)
    const survived = accept(s, { targetInstanceId: 'p' })
    expect([U(survived, 'p')!.damage, tokensOn(survived, 'p', TOKEN_EXPERIENCE)]).toEqual([1, 1])
    expect(U(accept(s, { targetInstanceId: 'w' }), 'w')).toBeUndefined()
  })

  it('IC27_031 BB-8: heals 1 from a friendly unit, and if it does, deals 1 to an enemy unit', () => {
    const s = attackBase(board({ units: [unit('b', 'IC27_031'), unit('p', 'PLAIN', { damage: 2 }), unit('q', 'PLAIN')] }, { units: [unit('e', 'TOUGH')] }), 'b')
    expect(unitOffers(s)).toEqual(['p'])
    expect(declinable(s)).toBe(false)
    const healed = accept(s, { targetInstanceId: 'p' })
    expect(U(healed, 'p')!.damage).toBe(1)
    expect(choice(healed)).toMatchObject({ kind: 'selectDamageTarget', amount: 1, unitTargets: ['e'], baseTargets: [] })
    noChoice(attackBase(board({ units: [unit('b', 'IC27_031'), unit('q', 'PLAIN')] }, { units: [unit('e', 'TOUGH')] }), 'b'))
  })

  it('IC27_040 Rose Tico: Shielded, and may give a Shield token to another Resistance unit', () => {
    const rose = play(board({ hand: ['IC27_040'] }), 'IC27_040')
    expect(tokensOn(rose, played(rose, 'IC27_040').instanceId, TOKEN_SHIELD)).toBe(1)
    const s = attackBase(board({ units: [unit('r', 'IC27_040'), unit('f', 'RES'), unit('p', 'PLAIN')] }, { units: [unit('e', 'RES')] }), 'r')
    expect(unitOffers(s)).toEqual(['e', 'f'])
    expect(declinable(s)).toBe(true)
    expect(tokensOn(accept(s, { targetInstanceId: 'f' }), 'f', TOKEN_SHIELD)).toBe(1)
  })

  it('IC27_179 Morgan Elsbeth: reveals the top card, draws it if it costs 6 or more, and otherwise discards it', () => {
    const big = attackBase(board({ units: [unit('m', 'IC27_179')], deck: ['BIG', 'PLAIN'] }), 'm')
    expect([big.players.player.hand, big.players.player.deck]).toEqual([['BIG'], ['PLAIN']])
    const small = attackBase(board({ units: [unit('m', 'IC27_179')], deck: ['PLAIN', 'BIG'] }), 'm')
    expect([small.players.player.hand, small.players.player.discard, small.players.player.deck]).toEqual([[], ['PLAIN'], ['BIG']])
  })
})

describe('IC27 units: When Defeated', () => {
  it('IC27_056 Allegiant General Pryde: an Experience token to the friendly unit with the most power, a tie chosen', () => {
    const one = defeatUnit(board({ units: [unit('g', 'IC27_056'), unit('p', 'PLAIN'), unit('b', 'BRUTE')] }, { units: [unit('e', 'BRUTE', { damage: 0 })] }), 'g')
    expect(unitOffers(one)).toEqual(['b'])
    expect(declinable(one)).toBe(false)
    const tied = defeatUnit(board({ units: [unit('g', 'IC27_056'), unit('p', 'PLAIN'), unit('q', 'PLAIN')] }), 'g')
    expect(unitOffers(tied)).toEqual(['p', 'q'])
    noChoice(defeatUnit(board({ units: [unit('g', 'IC27_056')] }), 'g'))
  })
})

describe('IC27 units: when another card enters play', () => {
  it('IC27_076 Clone Commander Cody: an Experience token to another friendly Republic unit entering play', () => {
    const rep = play(board({ hand: ['REP'], units: [unit('c', 'IC27_076')] }), 'REP')
    expect(tokensOn(rep, played(rep, 'REP').instanceId, TOKEN_EXPERIENCE)).toBe(1)
    const plain = play(board({ hand: ['PLAIN'], units: [unit('c', 'IC27_076')] }), 'PLAIN')
    expect(tokensOn(plain, played(plain, 'PLAIN').instanceId, TOKEN_EXPERIENCE)).toBe(0)
    const self = play(board({ hand: ['IC27_076'] }), 'IC27_076')
    expect(tokensOn(self, played(self, 'IC27_076').instanceId, TOKEN_EXPERIENCE)).toBe(0)
  })

  it('IC27_115 Poe Dameron: +1/+0 for the phase when you play another Resistance card', () => {
    const s = play(board({ hand: ['RES'], units: [unit('p', 'IC27_115')] }), 'RES')
    expect(effectivePower(s, U(s, 'p')!)).toBe(3)
    const plain = play(board({ hand: ['PLAIN'], units: [unit('p', 'IC27_115')] }), 'PLAIN')
    expect(effectivePower(plain, U(plain, 'p')!)).toBe(2)
    const self = play(board({ hand: ['IC27_115'] }), 'IC27_115')
    expect(effectivePower(self, played(self, 'IC27_115'))).toBe(2)
  })

  it('IC27_117 Hera Syndulla: 1 damage to a base when you play another Rebel card', () => {
    const s = play(board({ hand: ['REB'], units: [unit('h', 'IC27_117')] }), 'REB')
    expect(choice(s)).toMatchObject({ kind: 'selectDamageTarget', amount: 1, unitTargets: [] })
    expect(declinable(s)).toBe(false)
    noChoice(play(board({ hand: ['PLAIN'], units: [unit('h', 'IC27_117')] }), 'PLAIN'))
    noChoice(play(board({ hand: ['IC27_117'] }), 'IC27_117'))
  })
})

const useAction = (s: GameState, id: string) => resolve(s, { type: 'useAbility', instanceId: id, cardId: U(s, id)!.cardId, index: 0 })

describe('IC27 units: an Action that exhausts the unit', () => {
  it('IC27_107 Aurra Sing: Hidden, and exhausts to deal 4 damage to a unit on either side', () => {
    const s = useAction(board({ units: [unit('a', 'IC27_107'), unit('f', 'TOUGH')] }, { units: [unit('e', 'TOUGH')] }), 'a')
    expect(U(s, 'a')!.exhausted).toBe(true)
    expect(choice(s)).toMatchObject({ kind: 'selectDamageTarget', amount: 4, baseTargets: [] })
    expect(unitOffers(s)).toEqual(['a', 'e', 'f'])
    expect(U(accept(s, { targetInstanceId: 'e' }), 'e')!.damage).toBe(4)
    expect(has(board({ units: [unit('a', 'IC27_107')] }), 'a', 'Hidden')).toBe(true)
  })

  it('IC27_070 C-3PO: exhausts to give an Experience token to another unit, and draws if it then has 6 or more power', () => {
    const s = useAction(board({ units: [unit('c', 'IC27_070'), unit('b', 'BRUTE'), unit('p', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'c')
    expect(unitOffers(s)).toEqual(['b', 'e', 'p'])
    const big = accept(s, { targetInstanceId: 'b' })
    expect([tokensOn(big, 'b', TOKEN_EXPERIENCE), big.players.player.hand.length]).toEqual([1, 1])
    const small = accept(s, { targetInstanceId: 'p' })
    expect([tokensOn(small, 'p', TOKEN_EXPERIENCE), small.players.player.hand.length]).toEqual([1, 0])
  })
})

describe('IC27 units: On Attack, second batch', () => {
  it('IC27_102 Third Sister: 1 damage to a friendly ground unit and 1 to an enemy ground unit', () => {
    const s = attackBase(board({ units: [unit('t', 'IC27_102'), unit('f', 'TOUGH'), unit('sp', 'PLAIN', { arena: 'space' })] }, { units: [unit('e', 'TOUGH')] }), 't')
    // Two choices are owed at once, one per side, both mandatory.
    expect(s.pendingChoices!.map(c => (c as Extract<PendingChoice, { kind: 'selectDamageTarget' }>).unitTargets)).toEqual([['t', 'f'], ['e']])
    expect(declinable(s)).toBe(false)
    const second = resolve(s, { type: 'acceptChoice', choiceId: s.pendingChoices![0].id, targetInstanceId: 'f' })
    const done = resolve(second, { type: 'acceptChoice', choiceId: second.pendingChoices![0].id, targetInstanceId: 'e' })
    expect([U(done, 'f')!.damage, U(done, 'e')!.damage]).toEqual([1, 1])
  })

  it("IC27_104 The Inquisitor's TIE: each player with 4 or more cards in hand discards a card", () => {
    const four = ['PLAIN', 'PLAIN', 'PLAIN', 'PLAIN']
    const s = attackBase(board({ units: [unit('t', 'IC27_104', { arena: 'space' })], hand: four }, { hand: ['PLAIN', 'PLAIN', 'PLAIN'] }), 't')
    expect(s.pendingChoices).toHaveLength(1)
    expect(choice(s)).toMatchObject({ kind: 'selectDiscard', controller: 'player' })
    const both = attackBase(board({ units: [unit('t', 'IC27_104', { arena: 'space' })], hand: four }, { hand: four }), 't')
    expect(both.pendingChoices!.map(c => c.controller).sort()).toEqual(['opponent', 'player'])
  })

  it('IC27_113 Ezra Bridger: Raid 2, and gives another friendly Heroism unit Raid 2 for the phase', () => {
    const s = attackBase(board({ units: [unit('z', 'IC27_113'), unit('h', 'HERO'), unit('p', 'PLAIN')] }, { units: [unit('e', 'HERO')] }), 'z')
    expect(unitOffers(s)).toEqual(['h'])
    expect(declinable(s)).toBe(false)
    expect(has(accept(s, { targetInstanceId: 'h' }), 'h', 'Raid')).toBe(true)
  })

  it("IC27_126 Saw Gerrera: may double another friendly unit's power for the phase", () => {
    const s = attackBase(board({ units: [unit('g', 'IC27_126'), unit('b', 'BRUTE')] }, { units: [unit('e', 'PLAIN')] }), 'g')
    expect(unitOffers(s)).toEqual(['b'])
    expect(declinable(s)).toBe(true)
    const done = accept(s, { targetInstanceId: 'b' })
    expect(effectivePower(done, U(done, 'b')!)).toBe(10)
  })

  it('IC27_157 The Mandalorian: Shielded, and an exhausted defender gets -4/-0 for the attack', () => {
    const tired = attackUnit(board({ units: [unit('m', 'IC27_157')] }, { units: [unit('e', 'BRUTE', { exhausted: true })] }), 'm', 'e')
    expect(U(tired, 'm')!.damage).toBe(1)
    const fresh = attackUnit(board({ units: [unit('m', 'IC27_157')] }, { units: [unit('e', 'BRUTE')] }), 'm', 'e')
    expect(U(fresh, 'm')).toBeUndefined()
  })
})

describe("IC27_045 Qi'ra: two Experience tokens when played, and when defeated may give that many to a unit", () => {
  it('When Played: two Experience tokens to herself', () => {
    const s = play(board({ hand: ['IC27_045'] }), 'IC27_045')
    expect(tokensOn(s, played(s, 'IC27_045').instanceId, TOKEN_EXPERIENCE)).toBe(2)
  })

  it('When Defeated: may give a unit one Experience token for each that was on her', () => {
    const xp = (n: number) => Array.from({ length: n }, () => ({ cardId: TOKEN_EXPERIENCE, owner: 'player' as const }))
    const s = defeatUnit(board({ units: [unit('q', 'IC27_045', { upgrades: xp(3) }), unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'q')
    expect(choice(s)).toMatchObject({ kind: 'mayGiveTokens', count: 3 })
    expect(unitOffers(s)).toEqual(['e', 'f'])
    expect(declinable(s)).toBe(true)
    expect(tokensOn(accept(s, { targetInstanceId: 'f' }), 'f', TOKEN_EXPERIENCE)).toBe(3)
    noChoice(defeatUnit(board({ units: [unit('q', 'IC27_045'), unit('f', 'PLAIN')] }), 'q'))
  })
})

const xpOn = (n: number) => Array.from({ length: n }, () => ({ cardId: TOKEN_EXPERIENCE, owner: 'player' as const }))

describe('IC27 units: When Played, fourth batch', () => {
  it('IC27_029 Chimaera: Shielded; an Experience token to each friendly unit per upgrade on it, then heal 1 from your base per friendly upgrade', () => {
    const s = play(board({ hand: ['IC27_029'], base: { ...player().base, damage: 10 }, units: [unit('a', 'PLAIN', { upgrades: xpOn(2) }), unit('p', 'PLAIN')] },
      { units: [unit('e', 'PLAIN', { upgrades: xpOn(1) })] }), 'IC27_029')
    // Shielded and the When Played are both owed, and their controller orders them.
    expect(choice(s).kind).toBe('chooseNextTrigger')
    const outcome = (optionIndex: number) => {
      const done = accept(s, { optionIndex })
      noChoice(done)
      const chimaera = played(done, 'IC27_029').instanceId
      return [...['a', chimaera, 'p', 'e'].map(id => tokensOn(done, id, TOKEN_EXPERIENCE)), tokensOn(done, chimaera, TOKEN_SHIELD), ownBase(done)]
    }
    // Shield first: a gets 2 more, Chimaera 1 for its Shield, p none; then 4 + 2 friendly upgrades heal 6.
    // Ability first: Chimaera has nothing yet; 4 friendly upgrades heal 4, then the Shield arrives.
    expect([outcome(0), outcome(1)]).toEqual(expect.arrayContaining([[4, 1, 0, 1, 1, 4], [4, 0, 0, 1, 1, 6]]))
  })

  it('IC27_068 Devastator: Overwhelm; searches the top 5 for a Villainy unit costing 12 or less and plays it free', () => {
    const s = play(board({ hand: ['IC27_068'], deck: ['PLAIN', 'VIL', 'BIG'] }), 'IC27_068')
    expect(choice(s)).toMatchObject({ kind: 'searchPlayFree', revealed: ['PLAIN', 'VIL', 'BIG'], eligibleIndices: [1], budget: 12, playOne: true })
    expect(has(s, played(s, 'IC27_068').instanceId, 'Overwhelm')).toBe(true)
  })

  it("IC27_077 Mon Mothma: may attack with another unit, even exhausted; it gains Overwhelm and can't attack bases", () => {
    const s = play(board({ hand: ['IC27_077'], units: [unit('b', 'BRUTE', { exhausted: true })] }, { units: [unit('e', 'WEAK')] }), 'IC27_077')
    expect(declinable(s)).toBe(true)
    expect(legalMoves(s).some(m => m.type === 'attack' && m.attackerId === 'b' && m.target.kind === 'base')).toBe(false)
    const done = resolve(s, { type: 'attack', attackerId: 'b', choiceId: choice(s).id, target: { kind: 'unit', instanceId: 'e' } })
    expect([U(done, 'e'), baseDamage(done), has(done, 'b', 'Overwhelm')]).toEqual([undefined, 4, false])
  })

  it("IC27_119 Sabine Wren: Saboteur; discards 2 from a chosen deck, then may deal the difference in their costs to a unit", () => {
    const s = play(board({ hand: ['IC27_119'] }, { deck: ['BIG', 'PLAIN', 'PLAIN'], units: [unit('e', 'TOUGH')] }), 'IC27_119')
    expect(choice(s).kind).toBe('choosePlayerThen')
    const milled = accept(s, { optionIndex: 0 })
    expect(milled.players.opponent.discard).toEqual(['BIG', 'PLAIN'])
    expect(choice(milled)).toMatchObject({ kind: 'selectDamageTarget', amount: 4 })
    expect(declinable(milled)).toBe(true)
    const same = accept(play(board({ hand: ['IC27_119'] }, { deck: ['PLAIN', 'PLAIN'], units: [unit('e', 'TOUGH')] }), 'IC27_119'), { optionIndex: 0 })
    noChoice(same)
  })

  it('IC27_155 Han Solo: Saboteur; draws any card from the top 10, then discards a random card from hand', () => {
    const s = play(board({ hand: ['IC27_155', 'PLAIN'], deck: ['TOUGH', 'BIG'] }), 'IC27_155')
    expect(choice(s)).toMatchObject({ kind: 'searchDraw', eligibleIndices: [0, 1] })
    const done = accept(s, { deckIndex: 1 })
    expect([done.players.player.hand.length, done.players.player.discard.length]).toEqual([1, 1])
  })
})

describe('IC27 units: On Attack and When Defeated, fourth batch', () => {
  it('IC27_084 Negotiator: Sentinel; On Attack and When Defeated, resources the top card, then may return a friendly resource to hand', () => {
    const s = attackBase(board({ units: [unit('n', 'IC27_084', { arena: 'space' })], resources: ready(3), deck: ['BIG', 'PLAIN'] }), 'n')
    expect(s.players.player.resources).toHaveLength(4)
    expect(declinable(s)).toBe(true)
    expect(choice(s).kind).toBe('selectCardThen')
    const back = accept(s, { optionIndex: 0 })
    expect([back.players.player.resources.length, back.players.player.hand.length]).toEqual([3, 1])
    const died = defeatUnit(board({ units: [unit('n', 'IC27_084', { arena: 'space' })], resources: ready(3), deck: ['BIG'] }), 'n')
    expect(died.players.player.resources).toHaveLength(4)
    expect(has(board({ units: [unit('n', 'IC27_084', { arena: 'space' })] }), 'n', 'Sentinel')).toBe(true)
  })

  it('IC27_144 Jango Fett: Ambush; When Defeated, may discard a card to return an event from your discard pile to hand', () => {
    const s = defeatUnit(board({ units: [unit('j', 'IC27_144')], hand: ['PLAIN'], discard: ['EV'] }), 'j')
    expect(choice(s)).toMatchObject({ kind: 'selectDiscard' })
    expect(declinable(s)).toBe(true)
    const discarded = accept(s, { handIndex: 0 })
    expect(choice(discarded)).toMatchObject({ kind: 'selectFromDiscard', candidates: ['EV'] })
    expect(accept(discarded, { optionIndex: 0 }).players.player.hand).toEqual(['EV'])
    noChoice(defeatUnit(board({ units: [unit('j', 'IC27_144')], discard: ['EV'] }), 'j'))
  })
})

describe('IC27 events of several parts, each owed after the one before', () => {
  it('IC27_046 Vigilant Defense: +0/+3 and Sentinel to a friendly unit, heal 3 from a friendly unit or base, then defeat an enemy unit with 3 or less remaining HP', () => {
    const s = play(board({ hand: ['IC27_046'], base: { ...player().base, damage: 5 }, units: [unit('f', 'PLAIN')] },
      { units: [unit('e', 'PLAIN'), unit('t', 'TOUGH')] }), 'IC27_046')
    expect(choice(s)).toMatchObject({ kind: 'mayLastingBuff', hp: 3, targets: ['f'] })
    expect(declinable(s)).toBe(false)
    const buffed = accept(s, { targetInstanceId: 'f' })
    expect([stats(buffed, 'f'), has(buffed, 'f', 'Sentinel')]).toEqual([[2, 6], true])
    expect(choice(buffed)).toMatchObject({ kind: 'selectHealTarget', amount: 3, unitTargets: ['f'], baseTargets: ['player'] })
    const healed = accept(buffed, { baseTarget: 'player' })
    expect(ownBase(healed)).toBe(2)
    expect(unitOffers(healed)).toEqual(['e'])
    expect(declinable(healed)).toBe(false)
    expect(U(accept(healed, { targetInstanceId: 'e' }), 'e')).toBeUndefined()
  })

  it('IC27_087 Issue a Command: draws the top card if it is a unit, an Experience token to a friendly unit, then resources itself', () => {
    const unitOnTop = play(board({ hand: ['IC27_087'], deck: ['PLAIN', 'EV'], units: [unit('f', 'PLAIN')] }), 'IC27_087')
    expect(unitOnTop.players.player.hand).toEqual(['PLAIN'])
    expect(unitOffers(unitOnTop)).toEqual(['f'])
    const done = accept(unitOnTop, { targetInstanceId: 'f' })
    expect(tokensOn(done, 'f', TOKEN_EXPERIENCE)).toBe(1)
    expect(done.players.player.resources.map(r => r.cardId)).toContain('IC27_087')
    expect(done.players.player.discard).not.toContain('IC27_087')
    const eventOnTop = play(board({ hand: ['IC27_087'], deck: ['EV', 'PLAIN'] }), 'IC27_087')
    expect([eventOnTop.players.player.hand, eventOnTop.players.player.deck]).toEqual([[], ['EV', 'PLAIN']])
  })

  it('IC27_127 Act of Aggression: draw a card, may deal 3 damage to a unit, then +3/+0 and Overwhelm to a friendly unit', () => {
    const s = play(board({ hand: ['IC27_127'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'TOUGH')] }), 'IC27_127')
    expect(s.players.player.hand).toHaveLength(1)
    expect(choice(s)).toMatchObject({ kind: 'selectDamageTarget', amount: 3 })
    expect(declinable(s)).toBe(true)
    const hit = accept(s, { targetInstanceId: 'e' })
    expect(U(hit, 'e')!.damage).toBe(3)
    expect(choice(hit)).toMatchObject({ kind: 'mayLastingBuff', power: 3, targets: ['f'] })
    const done = accept(hit, { targetInstanceId: 'f' })
    expect([effectivePower(done, U(done, 'f')!), has(done, 'f', 'Overwhelm')]).toEqual([5, true])
    const skipped = skip(s)
    expect(choice(skipped)).toMatchObject({ kind: 'mayLastingBuff' })
  })
})

describe('IC27 units, fifth batch', () => {
  it('IC27_086 Enfys Nest: Ambush; +2/+0 and Overwhelm while attacking a unit that costs 3 or less', () => {
    const cheap = attackUnit(board({ units: [unit('n', 'IC27_086')] }, { units: [unit('e', 'WEAK')] }), 'n', 'e')
    expect([U(cheap, 'e'), baseDamage(cheap)]).toEqual([undefined, 5])
    const dear = attackUnit(board({ units: [unit('n', 'IC27_086')] }, { units: [unit('e', 'BIG')] }), 'n', 'e')
    expect([U(dear, 'e'), baseDamage(dear)]).toEqual([undefined, 0])
    const idle = board({ units: [unit('n', 'IC27_086')] })
    expect([effectivePower(idle, U(idle, 'n')!), has(idle, 'n', 'Overwhelm'), has(idle, 'n', 'Ambush')]).toEqual([4, false, true])
  })

  it('IC27_151 R2-D2: On Attack, choose one of ready a resource, 1 damage to a ground unit, or look at the top card and may discard it', () => {
    const spent = ready(3).map(r => ({ ...r, exhausted: true }))
    const s = attackBase(board({ units: [unit('r', 'IC27_151')], resources: spent, deck: ['BIG', 'PLAIN'] }, { units: [unit('e', 'TOUGH')] }), 'r')
    expect(choice(s)).toMatchObject({ kind: 'chooseMode', modes: ['ready', 'damage', 'look'] })
    expect(readyResources(accept(s, { optionIndex: 0 }))).toBe(1)
    const damage = accept(s, { optionIndex: 1 })
    expect(choice(damage)).toMatchObject({ kind: 'selectDamageTarget', amount: 1 })
    expect(unitOffers(damage)).toEqual(['e', 'r'])
    const look = accept(s, { optionIndex: 2 })
    expect(choice(look)).toMatchObject({ kind: 'peekTopDiscard', decks: ['player'] })
    expect(declinable(look)).toBe(true)
  })
})

describe('IC27 units, sixth batch: Actions', () => {
  it('IC27_057 Director Krennic: exhausts to play a unit costing 7 or more from hand for 2 less; not offered without one', () => {
    const s = useAction(board({ units: [unit('k', 'IC27_057')], hand: ['PLAIN', 'HUGE'] }), 'k')
    expect(U(s, 'k')!.exhausted).toBe(true)
    expect(choice(s)).toMatchObject({ kind: 'playCardFrom', zone: 'hand', costDelta: -2 })
    expect(legalMoves(s).filter(m => m.type === 'acceptChoice')).toHaveLength(1)
    const done = accept(s, { optionIndex: 0 })
    expect(done.players.player.units.some(u => u.cardId === 'HUGE')).toBe(true)
    expect(readyResources(done)).toBe(15)
    const none = board({ units: [unit('k', 'IC27_057')], hand: ['PLAIN'] })
    expect(legalMoves(none).some(m => m.type === 'useAbility' && m.instanceId === 'k')).toBe(false)
  })

  it('IC27_060 Jabba the Hutt: exhausts to choose an enemy unit; attackers get +4/+0 against it this phase', () => {
    const s = useAction(board({ units: [unit('j', 'IC27_060'), unit('p', 'PLAIN')] }, { units: [unit('e', 'TOUGH')] }), 'j')
    expect(unitOffers(s)).toEqual(['e'])
    expect(declinable(s)).toBe(false)
    // The action ends the player's turn, so the attack is set up as their next action.
    const marked: GameState = { ...accept(s, { targetInstanceId: 'e' }), activePlayer: 'player' }
    expect(U(attackUnit(marked, 'p', 'e'), 'e')!.damage).toBe(6)
  })

  it('IC27_120 Rey: pay 1 and discard a card to attack with a unit that gets +2/+0 for the attack', () => {
    const s = useAction(board({ units: [unit('r', 'IC27_120'), unit('p', 'PLAIN')], hand: ['TOUGH'] }), 'r')
    expect(readyResources(s)).toBe(19)
    expect(choice(s)).toMatchObject({ kind: 'selectDiscard' })
    const discarded = accept(s, { handIndex: 0 })
    expect(discarded.players.player.discard).toEqual(['TOUGH'])
    const attacked = resolve(discarded, { type: 'attack', attackerId: 'p', choiceId: choice(discarded).id, target: { kind: 'base' } })
    expect(baseDamage(attacked)).toBe(4)
    const empty = board({ units: [unit('r', 'IC27_120'), unit('p', 'PLAIN')] })
    expect(legalMoves(empty).some(m => m.type === 'useAbility' && m.instanceId === 'r')).toBe(false)
  })
})

describe('IC27 units, sixth batch: triggers', () => {
  it('IC27_122 The Ghost: Overwhelm; a friendly unit damaging the enemy base draws a card while you hold 7 or fewer', () => {
    const s = attackBase(board({ units: [unit('g', 'IC27_122', { arena: 'space' }), unit('p', 'PLAIN')] }), 'p')
    expect(s.players.player.hand).toHaveLength(1)
    const full = Array.from({ length: 8 }, () => 'PLAIN')
    expect(attackBase(board({ units: [unit('g', 'IC27_122', { arena: 'space' }), unit('p', 'PLAIN')], hand: full }), 'p').players.player.hand).toHaveLength(8)
    // An enemy Ghost does not draw when its own base is the one damaged.
    const theirs = attackBase(board({ units: [unit('p', 'PLAIN')] }, { units: [unit('g', 'IC27_122', { arena: 'space' })] }), 'p')
    expect([baseDamage(theirs), theirs.players.opponent.hand.length]).toEqual([2, 0])
  })

  it('IC27_158 Millennium Falcon: When Attack Ends, may pay 1 to return a friendly unit costing 3 or less, then may play it free', () => {
    const s = attackBase(board({ units: [unit('m', 'IC27_158', { arena: 'space' }), unit('p', 'PLAIN'), unit('h', 'HUGE')] }), 'm')
    expect(choice(s)).toMatchObject({ kind: 'mayPayThen', cost: 1 })
    expect(declinable(s)).toBe(true)
    const paid = accept(s)
    expect(readyResources(paid)).toBe(19)
    expect(unitOffers(paid)).toEqual(['p'])
    const returned = accept(paid, { targetInstanceId: 'p' })
    expect(returned.players.player.hand).toEqual(['PLAIN'])
    expect(choice(returned)).toMatchObject({ kind: 'playUnitFromHand', optional: true })
  })

  it("IC27_167 Lando Calrissian: returns 3 friendly resources to hand, then may resource up to 3 cards from hand", () => {
    // 10 resources: he costs 7 here with the off-aspect penalty, and all 10 stay in play once paid.
    const s = play(board({ hand: ['IC27_167'], resources: ready(10) }), 'IC27_167')
    const pick = (st: GameState) => accept(st, { optionIndex: 0 })
    expect(declinable(s)).toBe(false)
    const back = pick(pick(pick(s)))
    expect([back.players.player.resources.length, back.players.player.hand.length]).toEqual([7, 3])
    expect(choice(back)).toMatchObject({ kind: 'selectHandCardThen', optional: true })
    const one = accept(back, { handIndex: 0 })
    expect([one.players.player.resources.length, one.players.player.hand.length]).toEqual([8, 2])
    const stopped = skip(one)
    noChoice(stopped)
    expect(stopped.players.player.resources).toHaveLength(8)
  })
})

describe('IC27 units, seventh batch', () => {
  it('IC27_019 Soulless One: the chosen enemy ground unit gets -3/-0 while this unit is in play', () => {
    const s = play(board({ hand: ['IC27_019'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'BRUTE'), unit('sp', 'BRUTE', { arena: 'space' })] }), 'IC27_019')
    expect(unitOffers(s)).toEqual(['e'])
    expect(declinable(s)).toBe(false)
    const chosen = accept(s, { targetInstanceId: 'e' })
    expect([effectivePower(chosen, U(chosen, 'e')!), effectivePower(chosen, U(chosen, 'sp')!)]).toEqual([2, 5])
    const gone = defeatUnit(chosen, played(chosen, 'IC27_019').instanceId)
    expect(effectivePower(gone, U(gone, 'e')!)).toBe(5)
  })

  it("IC27_063 Kylo's TIE Silencer: Restore 1; discarded from your hand, it may be played from your discard pile this phase, paying its cost", () => {
    const s = discardCards(board({ hand: ['IC27_063'] }), 'player', 'hand', [0])
    expect(s.discardPlayGrants).toEqual([expect.objectContaining({ player: 'player', owner: 'player', cardId: 'IC27_063' })])
    expect(s.discardPlayGrants![0].free).toBeUndefined()
    const played = resolve(s, { type: 'playFromDiscard', grantIndex: 0 })
    expect(played.players.player.units.some(u => u.cardId === 'IC27_063')).toBe(true)
    expect(readyResources(played)).toBeLessThan(20)
    expect(discardCards(board({ deck: ['IC27_063'] }), 'player', 'deck', [0]).discardPlayGrants ?? []).toHaveLength(0)
  })

  it('IC27_106 Kylo Ren: Hidden; readies himself on his first attack of the phase only', () => {
    const s = attackBase(board({ units: [unit('k', 'IC27_106')] }), 'k')
    expect(U(s, 'k')!.exhausted).toBe(false)
    const again = attackBase({ ...s, activePlayer: 'player' }, 'k')
    expect(U(again, 'k')!.exhausted).toBe(true)
    expect(has(board({ units: [unit('k', 'IC27_106')] }), 'k', 'Hidden')).toBe(true)
  })
})

describe('IC27 units, eighth batch', () => {
  it('IC27_035 Yoda: On Attack, may choose an enemy unit; combat damage to and by it is prevented this phase', () => {
    const s = attackUnit(board({ units: [unit('y', 'IC27_035')] }, { units: [unit('e', 'BRUTE')] }), 'y', 'e')
    expect(unitOffers(s)).toEqual(['e'])
    expect(declinable(s)).toBe(true)
    const shielded = accept(s, { targetInstanceId: 'e' })
    expect([U(shielded, 'y')!.damage, U(shielded, 'e')!.damage]).toEqual([0, 0])
    const plain = skip(s)
    expect([U(plain, 'y'), U(plain, 'e')!.damage]).toEqual([undefined, 3])
  })

  it('IC27_042 Obi-Wan Kenobi: may play a unit defeated this phase from discard for 5 less, or give a unit that entered play this phase -5/-5', () => {
    const over = { phaseEvents: phaseEvents({ defeated: { player: ['PLAIN'], opponent: [] }, enteredPlay: { player: [], opponent: ['e'] } }) }
    const s = play(board({ hand: ['IC27_042'], discard: ['PLAIN', 'TOUGH'] }, { units: [unit('e', 'BRUTE'), unit('o', 'BRUTE')] }, over), 'IC27_042')
    expect(choice(s)).toMatchObject({ kind: 'chooseMode', modes: ['play', 'shrink', 'none'] })
    const replay = accept(s, { optionIndex: 0 })
    expect(choice(replay)).toMatchObject({ kind: 'playCardFrom', zone: 'discard', costDelta: -5, candidates: [expect.objectContaining({ cardId: 'PLAIN' })] })
    const shrink = accept(s, { optionIndex: 1 })
    expect(choice(shrink)).toMatchObject({ kind: 'mayLastingBuff', power: -5, hp: -5 })
    expect(unitOffers(shrink)).toEqual([played(shrink, 'IC27_042').instanceId, 'e'].sort())
    noChoice(accept(s, { optionIndex: 2 }))
  })

  it('IC27_066 Mother Talzin: may play a Villainy unit costing 4 or less from discard free; damage to her equal to its cost unless it is Night or Undead', () => {
    const s = play(board({ hand: ['IC27_066'], discard: ['VIL3', 'NIGHT3', 'VIL', 'PLAIN'] }), 'IC27_066')
    expect(choice(s)).toMatchObject({ kind: 'playCardFrom', zone: 'discard', free: true })
    expect(declinable(s)).toBe(true)
    const indexOf = (st: GameState, id: string) => (choice(st) as Extract<PendingChoice, { kind: 'playCardFrom' }>).candidates.findIndex(c => c.cardId === id)
    expect((choice(s) as Extract<PendingChoice, { kind: 'playCardFrom' }>).candidates.map(c => c.cardId).sort()).toEqual(['NIGHT3', 'VIL3'])
    const plain = accept(s, { optionIndex: indexOf(s, 'VIL3') })
    expect(played(plain, 'IC27_066').damage).toBe(3)
    const night = accept(s, { optionIndex: indexOf(s, 'NIGHT3') })
    expect(played(night, 'IC27_066').damage).toBe(0)
  })

  it('IC27_123 Jyn Erso: Saboteur; readies up to 3 units with combined cost 7 or less, each gaining Saboteur for the phase', () => {
    const tired = { exhausted: true }
    const s = play(board({ hand: ['IC27_123'], units: [unit('a', 'PLAIN', tired), unit('w', 'WEAK', tired), unit('b', 'BIG', tired), unit('h', 'HUGE', tired), unit('r', 'PLAIN')] }), 'IC27_123')
    expect(unitOffers(s)).toEqual(['a', 'b', 'h', 'w'])
    expect(declinable(s)).toBe(true)
    const first = accept(s, { targetInstanceId: 'a' })
    expect([U(first, 'a')!.exhausted, has(first, 'a', 'Saboteur')]).toEqual([false, true])
    expect(unitOffers(first)).toEqual(['w'])
    const second = accept(first, { targetInstanceId: 'w' })
    noChoice(second)
    expect(has(second, 'r', 'Saboteur')).toBe(false)
  })

  it('IC27_159 Princess Leia: When Played and On Attack, exhausts up to 2 units in one arena with combined cost 4 or less', () => {
    const s = play(board({ hand: ['IC27_159'] }, { units: [unit('p', 'PLAIN'), unit('w', 'WEAK'), unit('b', 'BIG'), unit('sp', 'SP', { arena: 'space' })] }), 'IC27_159')
    expect(unitOffers(s)).toEqual(['p', 'sp', 'w'])
    expect(declinable(s)).toBe(true)
    const first = accept(s, { targetInstanceId: 'p' })
    expect(U(first, 'p')!.exhausted).toBe(true)
    expect(unitOffers(first)).toEqual(['w'])
    const second = accept(first, { targetInstanceId: 'w' })
    noChoice(second)
    expect(U(second, 'w')!.exhausted).toBe(true)
    expect(unitOffers(attackBase(board({ units: [unit('l', 'IC27_159')] }, { units: [unit('p', 'PLAIN')] }), 'l'))).toEqual(['p'])
  })
})

describe('IC27 units, ninth batch', () => {
  it('IC27_021 General Grievous: each upgrade you play on him offers a choice not yet made this phase', () => {
    const upgrade = (s: GameState) => resolve({ ...s, activePlayer: 'player' }, { type: 'playUpgrade', handIndex: s.players.player.hand.indexOf('UPG'), targetInstanceId: 'g' })
    const s = upgrade(board({ hand: ['UPG', 'UPG'], units: [unit('g', 'IC27_021')], base: { ...player().base, damage: 5 } }))
    expect(choice(s)).toMatchObject({ kind: 'chooseMode', modes: ['experience', 'heal', 'draw'] })
    const drew = accept(s, { optionIndex: 2 })
    expect(drew.players.player.hand).toEqual(['UPG', 'PLAIN'])
    const again = upgrade(drew)
    expect(choice(again)).toMatchObject({ kind: 'chooseMode', modes: ['experience', 'heal'] })
    expect(ownBase(accept(again, { optionIndex: 1 }))).toBe(2)
    const other = board({ hand: ['UPG'], units: [unit('g', 'IC27_021'), unit('p', 'PLAIN')] })
    noChoice(resolve(other, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'p' }))
  })

  it('IC27_049 Dexter Jettster: On Attack, may pay 1 to look at the top 3, bottom any of them and order the rest', () => {
    const s = attackBase(board({ units: [unit('d', 'IC27_049')], deck: ['PLAIN', 'TOUGH', 'BIG', 'WEAK'] }), 'd')
    expect(choice(s)).toMatchObject({ kind: 'mayPayThen', cost: 1 })
    const looked = accept(s)
    expect(choice(looked)).toMatchObject({ kind: 'selectCardThen', candidates: ['PLAIN', 'TOUGH', 'BIG'] })
    const bottomed = accept(looked, { optionIndex: 1 })
    expect(bottomed.players.player.deck).toEqual(['PLAIN', 'BIG', 'WEAK', 'TOUGH'])
    expect(choice(bottomed)).toMatchObject({ kind: 'selectCardThen', candidates: ['PLAIN', 'BIG'] })
    const kept = skip(bottomed)
    expect(choice(kept)).toMatchObject({ kind: 'selectCardThen', candidates: ['PLAIN', 'BIG'] })
    const ordered = accept(kept, { optionIndex: 1 })
    noChoice(ordered)
    expect(ordered.players.player.deck).toEqual(['BIG', 'PLAIN', 'WEAK', 'TOUGH'])
  })

  it('IC27_049 Dexter Jettster: keeping all 3 orders them one pick at a time', () => {
    const looked = accept(attackBase(board({ units: [unit('d', 'IC27_049')], deck: ['PLAIN', 'TOUGH', 'BIG', 'WEAK'] }), 'd'))
    const first = accept(skip(looked), { optionIndex: 2 })
    expect(choice(first)).toMatchObject({ kind: 'selectCardThen', candidates: ['PLAIN', 'TOUGH'] })
    const done = accept(first, { optionIndex: 1 })
    noChoice(done)
    expect(done.players.player.deck).toEqual(['BIG', 'TOUGH', 'PLAIN', 'WEAK'])
  })

  it('IC27_138 Banshee: On Attack, may search the top 5 for a non-unit card and put it on top of the deck', () => {
    const s = attackBase(board({ units: [unit('b', 'IC27_138', { arena: 'space' })], deck: ['PLAIN', 'EV', 'BIG', 'TOUGH', 'WEAK', 'HUGE'] }), 'b')
    expect(choice(s)).toMatchObject({ kind: 'searchDraw', revealed: ['PLAIN', 'EV', 'BIG', 'TOUGH', 'WEAK'], eligibleIndices: [1], toTop: true })
    expect(declinable(s)).toBe(true)
    const done = accept(s, { deckIndex: 1 })
    expect(done.players.player.hand).toEqual([])
    expect(done.players.player.deck[0]).toBe('EV')
    expect(done.players.player.deck[1]).toBe('HUGE')
    expect(done.players.player.deck).toHaveLength(6)
  })

  it('IC27_142 Greedo: Ambush; deals combat damage after the unit he fights, attacking or defending', () => {
    const attacking = attackUnit(board({ units: [unit('g', 'IC27_142')] }, { units: [unit('e', 'BRUTE')] }), 'g', 'e')
    expect([U(attacking, 'g'), U(attacking, 'e')!.damage]).toEqual([undefined, 0])
    const survives = attackUnit(board({ units: [unit('g', 'IC27_142')] }, { units: [unit('e', 'PLAIN')] }), 'g', 'e')
    expect([U(survives, 'g')!.damage, U(survives, 'e')]).toEqual([2, undefined])
    const defending = attackUnit(board({ units: [unit('a', 'BRUTE')] }, { units: [unit('g', 'IC27_142')] }), 'a', 'g')
    expect([U(defending, 'g'), U(defending, 'a')!.damage]).toEqual([undefined, 0])
    expect(has(board({ units: [unit('g', 'IC27_142')] }), 'g', 'Ambush')).toBe(true)
  })
})

describe('IC27 units, tenth batch: costs', () => {
  it("IC27_043 Raddus: Restore 3; while he is exhausted, opponents' cards cost 3 more", () => {
    const raddus = (exhausted: boolean) => board({}, { units: [unit('r', 'IC27_043', { arena: 'space', exhausted })] })
    expect(effectiveCost(raddus(true), 'player', F.PLAIN) - effectiveCost(raddus(false), 'player', F.PLAIN)).toBe(3)
    expect(effectiveCost(raddus(true), 'opponent', F.PLAIN)).toBe(effectiveCost(raddus(false), 'opponent', F.PLAIN))
    expect(has(raddus(false), 'r', 'Restore')).toBe(true)
  })

  it('IC27_145 Poggle the Lesser: On Attack, may pay 1 and discard a card; then the next card you play this phase costs 3 less', () => {
    const s = attackBase(board({ units: [unit('p', 'IC27_145')], hand: ['TOUGH'] }), 'p')
    expect(choice(s)).toMatchObject({ kind: 'mayPayThen', cost: 1 })
    expect(declinable(s)).toBe(true)
    const paid = accept(s)
    expect(choice(paid)).toMatchObject({ kind: 'selectDiscard' })
    const done = accept(paid, { handIndex: 0 })
    expect([readyResources(done), done.players.player.discard]).toEqual([19, ['TOUGH']])
    expect(effectiveCost(done, 'player', F.BIG)).toBe(effectiveCost(board(), 'player', F.BIG) - 3)
    noChoice(attackBase(board({ units: [unit('p', 'IC27_145')] }), 'p'))
  })

  it('IC27_149 The Invisible Hand: When Played and When Defeated, the next card you play this phase costs 9 less', () => {
    const fullBig = effectiveCost(board(), 'player', F.HUGE)
    const s = play(board({ hand: ['IC27_149'] }), 'IC27_149')
    expect(effectiveCost(s, 'player', F.HUGE)).toBe(Math.max(0, fullBig - 9))
    const died = defeatUnit(board({ units: [unit('h', 'IC27_149', { arena: 'space' })] }), 'h')
    expect(effectiveCost(died, 'player', F.HUGE)).toBe(Math.max(0, fullBig - 9))
  })

  it('IC27_078 Anakin Skywalker: When Defeated, searches the deck for Darth Vader; in your discard pile, your Darth Vader cards have no aspect penalty', () => {
    const s = defeatUnit(board({ units: [unit('a', 'IC27_078')], deck: ['PLAIN', 'VADER', 'TOUGH'] }), 'a')
    expect(choice(s)).toMatchObject({ kind: 'searchDraw', revealed: ['PLAIN', 'VADER', 'TOUGH'], eligibleIndices: [1], shuffle: true })
    expect(accept(s, { deckIndex: 1 }).players.player.hand).toEqual(['VADER'])
    const penalty = effectiveCost(board(), 'player', F.VADER) - F.VADER.cost
    expect(penalty).toBeGreaterThan(0)
    expect(effectiveCost(board({ discard: ['IC27_078'] }), 'player', F.VADER)).toBe(F.VADER.cost)
    expect(effectiveCost(board({ discard: ['IC27_078'] }), 'player', F.BIG)).toBe(effectiveCost(board(), 'player', F.BIG))
    expect(effectiveCost(board({}, { discard: ['IC27_078'] }), 'player', F.VADER)).toBe(F.VADER.cost + penalty)
  })
})

describe('IC27 units, eleventh batch', () => {
  it('IC27_089 Maz Kanata: Hidden; an Experience token each time her controller resources a card, the regroup phase included', () => {
    const maz = (theirs = false) => board(theirs ? {} : { units: [unit('m', 'IC27_089')] }, theirs ? { units: [unit('m', 'IC27_089')] } : {})
    expect(tokensOn(addResource(maz(), 'player', 'PLAIN'), 'm', TOKEN_EXPERIENCE)).toBe(1)
    expect(tokensOn(resourceTopOfDeck(maz(), 'player'), 'm', TOKEN_EXPERIENCE)).toBe(1)
    expect(tokensOn(addResource(maz(true), 'player', 'PLAIN'), 'm', TOKEN_EXPERIENCE)).toBe(0)
    const regroup: GameState = { ...maz(), phase: 'regroup', regroupResourced: { player: false, opponent: false }, players: { ...maz().players, player: { ...maz().players.player, hand: ['PLAIN'] } } }
    expect(tokensOn(resolve(regroup, { type: 'resourceCard', handIndex: 0 }), 'm', TOKEN_EXPERIENCE)).toBe(1)
    expect(tokensOn(resolve(regroup, { type: 'skipResource' }), 'm', TOKEN_EXPERIENCE)).toBe(0)
    expect(has(maz(), 'm', 'Hidden')).toBe(true)
  })

  it('IC27_172 Razor Crest: every unit, on either side, loses its When Defeated abilities', () => {
    const blackOne = (crest: Side, theirs: Side = {}) => defeatUnit(board({ units: [unit('b', 'IC27_116', { arena: 'space' })], ...crest }, theirs), 'b').players.player.hand.length
    expect(blackOne({})).toBe(1)
    expect(blackOne({ units: [unit('b', 'IC27_116', { arena: 'space' }), unit('c', 'IC27_172', { arena: 'space' })] })).toBe(0)
    expect(blackOne({}, { units: [unit('c', 'IC27_172', { arena: 'space' })] })).toBe(0)
    // Defeated together, the Razor Crest's text still applies to the unit going down with it.
    const together = defeatUnits(board({ units: [unit('b', 'IC27_116', { arena: 'space' }), unit('c', 'IC27_172', { arena: 'space' })] }), ['b', 'c'])
    expect(together.players.player.hand).toHaveLength(0)
  })
})

describe('IC27 units, twelfth batch', () => {
  describe('IC27_148 Count Dooku', () => {
    const tired = { exhausted: true }
    const theirs = () => [unit('g1', 'PLAIN', tired), unit('g2', 'BRUTE', tired), unit('s1', 'SP', { arena: 'space', exhausted: true }), unit('ok', 'PLAIN')]
    /** The ready step, reached by the opponent's regroup resource decision. */
    const readyStep = (mine: Side) => resolve(board(mine, { units: theirs() }, {
      phase: 'regroup', regroupResourced: { player: true, opponent: false }, activePlayer: 'opponent',
    }), { type: 'skipResource' })
    const exhausted = (s: GameState) => all(s).filter(u => u.exhausted).map(u => u.instanceId).sort()

    it("his controller's opponent chooses the 1 ground unit that readies; their 1 space unit and his side ready as usual", () => {
      const s = readyStep({ units: [unit('d', 'IC27_148', tired), unit('mine', 'PLAIN', tired)] })
      expect(s.phase).toBe('regroup')
      expect(choice(s)).toMatchObject({ kind: 'selectUnitThen', controller: 'opponent', targets: ['g1', 'g2'] })
      expect(s.activePlayer).toBe('opponent')
      const done = accept(s, { targetInstanceId: 'g1' })
      noChoice(done)
      expect(done.phase).toBe('action')
      expect(exhausted(done)).toEqual(['g2'])
    })

    it('asks nothing without him, and nothing when an arena has only one unit to ready', () => {
      const without = readyStep({ units: [unit('mine', 'PLAIN', tired)] })
      noChoice(without)
      expect(without.phase).toBe('action')
      expect(exhausted(without)).toEqual([])
      const one = resolve(board({ units: [unit('d', 'IC27_148')] }, { units: [unit('g1', 'PLAIN', tired), unit('s1', 'SP', { arena: 'space', exhausted: true })] }, {
        phase: 'regroup', regroupResourced: { player: true, opponent: false }, activePlayer: 'opponent',
      }), { type: 'skipResource' })
      noChoice(one)
      expect(exhausted(one)).toEqual([])
    })

    it('readies the strongest unit of the arena where no choice is put to the player (a simulated regroup)', () => {
      const s = board({ units: [unit('d', 'IC27_148')] }, { units: theirs() }, { simulatedRegroup: true, consecutivePasses: 1, activePlayer: 'opponent' })
      const done = resolve(s, { type: 'pass' })
      expect(done.phase).toBe('action')
      expect(exhausted(done)).toEqual(['g1'])
    })

    it('When Played: may exhaust a unit, either side', () => {
      const s = play(board({ hand: ['IC27_148'], units: [unit('f', 'PLAIN')] }, { units: [unit('e', 'PLAIN')] }), 'IC27_148')
      expect(choice(s)).toMatchObject({ kind: 'mayExhaustUnit' })
      expect(declinable(s)).toBe(true)
      expect(unitOffers(s)).toEqual(expect.arrayContaining(['e', 'f']))
      expect(U(accept(s, { targetInstanceId: 'e' }), 'e')!.exhausted).toBe(true)
    })
  })

  describe('IC27_147 Asajj Ventress', () => {
    const penalty = () => effectiveCost(board(), 'player', F.IC27_147) - F.IC27_147.cost
    const attack = (mine: Side, attacker = 'a') => attackBase(board({ hand: ['IC27_147'], ...mine }), attacker)
    const asajj = (s: GameState) => s.players.player.units.find(u => u.cardId === 'IC27_147')

    it('offers to take over a friendly ground attack on a base, at 5 plus her aspect penalty', () => {
      const s = attack({ units: [unit('a', 'PLAIN')] })
      expect(choice(s)).toMatchObject({ kind: 'mayPayThen', controller: 'player', cost: 5 + penalty() })
      expect(baseDamage(s)).toBe(0)
      const done = accept(s)
      noChoice(done)
      expect(U(done, 'a')).toBeUndefined()
      expect(done.players.player.hand).toEqual(['PLAIN'])
      expect(asajj(done)).toMatchObject({ arena: 'ground', exhausted: true })
      expect(baseDamage(done)).toBe(F.IC27_147.power)
      expect(readyResources(done)).toBe(20 - 5 - penalty())
      expect(done.attackingInstanceId).toBeUndefined()
      expect(done.activePlayer).toBe('opponent')
    })

    it('declined, the attacker deals its own damage and she stays in hand', () => {
      const done = skip(attack({ units: [unit('a', 'PLAIN')] }))
      noChoice(done)
      expect(baseDamage(done)).toBe(F.PLAIN.power)
      expect(done.players.player.hand).toEqual(['IC27_147'])
      expect(U(done, 'a')).toBeDefined()
    })

    it('is not offered for a space attacker, an attack on a unit, an unaffordable cost, or from the discard pile', () => {
      noChoice(attack({ units: [unit('a', 'SP', { arena: 'space' })] }))
      const onUnit = attackUnit(board({ hand: ['IC27_147'], units: [unit('a', 'PLAIN')] }, { units: [unit('e', 'TOUGH')] }), 'a', 'e')
      expect((onUnit.pendingChoices ?? []).some(c => c.kind === 'mayPayThen')).toBe(false)
      noChoice(attack({ units: [unit('a', 'PLAIN')], resources: ready(4) }))
      noChoice(attackBase(board({ discard: ['IC27_147'], units: [unit('a', 'PLAIN')] }), 'a'))
    })
  })
})
