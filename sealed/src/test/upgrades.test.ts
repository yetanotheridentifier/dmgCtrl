import { describe, it, expect } from 'vitest'
import { effectivePower, effectiveHp } from '../engine/stats'
import { unitHasKeyword, unitKeywordValue } from '../engine/keywords'
import { legalMoves } from '../engine/legalMoves'
import { resolve } from '../engine/resolve'
import { normaliseCard } from '../engine/cardDb'
import { card, state, unit, player, ready, CARDS } from './helpers/engineFixtures'
import { TOKEN_EXPERIENCE, TOKEN_SHIELD, TOKEN_ADVANTAGE } from '../engine/tokenUpgrades'
import type { GameState, PendingChoice, PlayerId, UpgradeAttachment } from '../engine/types'
import { pushChoice } from '../engine/types'
import { registerCard } from '../engine/abilities'
import '../engine/cardDefinitions' // side effect: registers card behaviours

const UPGRADE = (over: Partial<Parameters<typeof card>[0]> = {}) =>
  card({ id: 'TST_UP', type: 'upgrade', cost: 1, power: 0, hp: 0, ...over })

/** An attachment record: an upgrade card owned by `owner` (defaults to player). */
const att = (cardId: string, owner: PlayerId = 'player'): UpgradeAttachment => ({ cardId, owner })
const hasUpgrade = (u: { upgrades: UpgradeAttachment[] }, cardId: string) => u.upgrades.some(a => a.cardId === cardId)

/** A card pool with a few upgrade cards for attachment tests. */
function withUpgrades() {
  return state({
    cards: {
      ...CARDS,
      TST_UP_STAT: card({ id: 'TST_UP_STAT', type: 'upgrade', cost: 2, power: 2, hp: 2 }), // +2/+2
      TST_UP_SENT: card({ id: 'TST_UP_SENT', type: 'upgrade', cost: 1, power: 0, hp: 0, keywords: [{ name: 'Sentinel' }] }),
      TST_UP_RAID: card({ id: 'TST_UP_RAID', type: 'upgrade', cost: 1, power: 0, hp: 0, keywords: [{ name: 'Raid', value: 1 }] }),
    },
  })
}

describe('upgrade stat modifiers', () => {
  it('adds an attached upgrade’s power/HP to the unit', () => {
    const s = withUpgrades()
    const u = unit('u1', 'TST_U1', { upgrades: [att('TST_UP_STAT')] }) // base 3/4 + 2/2
    expect(effectivePower(s, u)).toBe(5)
    expect(effectiveHp(s, u)).toBe(6)
  })

  it('sums multiple attached upgrades', () => {
    const s = withUpgrades()
    const u = unit('u1', 'TST_U1', { upgrades: [att('TST_UP_STAT'), att('TST_UP_STAT')] })
    expect(effectivePower(s, u)).toBe(7)
    expect(effectiveHp(s, u)).toBe(8)
  })

  it('leaves a unit with no upgrades on its printed stats', () => {
    const s = withUpgrades()
    expect(effectivePower(s, unit('u1', 'TST_U1'))).toBe(3)
    expect(effectiveHp(s, unit('u1', 'TST_U1'))).toBe(4)
  })

  it('a power upgrade increases the damage the unit deals in an attack', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ cost: 1, power: 2, hp: 0 }) },
      players: {
        player: player({ units: [unit('u1', 'TST_U1', { upgrades: [att('TST_UP')] })] }), // 3 power + 2
        opponent: player(),
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'base' } })
    expect(next.players.opponent.base.damage).toBe(5)
  })

  it('a real normalised stat upgrade (Entrenched, Power 3) boosts attack via the data path', () => {
    // Entrenched (SOR_072) is a real +3/+3 upgrade — proving the SWUDB→engine path
    // applies the modifier, not just synthetic test cards.
    const entrenched = normaliseCard({ Set: 'SOR', Number: '072', Name: 'Entrenched', Type: 'Upgrade', Power: '3', HP: '3' })
    const s = state({
      cards: { ...CARDS, SOR_072: entrenched },
      players: {
        player: player({ units: [unit('u1', 'TST_U1', { upgrades: [att('SOR_072')] })] }), // 3 base + 3
        opponent: player(),
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'base' } })
    expect(next.players.opponent.base.damage).toBe(6)
  })
})

describe('upgrade granted keywords', () => {
  it('a unit gains a keyword from an attached upgrade', () => {
    const s = withUpgrades()
    expect(unitHasKeyword(s, unit('u1', 'TST_U1', { upgrades: [att('TST_UP_SENT')] }), 'Sentinel')).toBe(true)
    expect(unitHasKeyword(s, unit('u2', 'TST_U1'), 'Sentinel')).toBe(false)
  })

  it('stacks keyword values across the card and its upgrades', () => {
    const s = state({
      cards: {
        ...CARDS,
        TST_R2: card({ id: 'TST_R2', type: 'unit', arena: 'ground', power: 2, hp: 4, keywords: [{ name: 'Raid', value: 2 }] }),
        TST_UP_RAID: card({ id: 'TST_UP_RAID', type: 'upgrade', keywords: [{ name: 'Raid', value: 1 }] }),
      },
    })
    expect(unitKeywordValue(s, unit('u1', 'TST_R2', { upgrades: [att('TST_UP_RAID')] }), 'Raid')).toBe(3)
  })

  it('Raid granted by an upgrade boosts attacking power only', () => {
    const s = withUpgrades()
    const u = unit('u1', 'TST_U1', { upgrades: [att('TST_UP_RAID')] }) // base 3/4, +Raid 1
    expect(effectivePower(s, u)).toBe(3)
    expect(effectivePower(s, u, { attacking: true })).toBe(4)
  })
})

describe('playing upgrades — legal moves', () => {
  it('offers playUpgrade for an affordable upgrade onto any unit (friendly or enemy)', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ cost: 1 }) },
      players: {
        player: player({ hand: ['TST_UP'], resources: ready(3), units: [unit('u1', 'TST_U1')] }),
        opponent: player({ units: [unit('e1', 'TST_U2')] }),
      },
    })
    const ups = legalMoves(s).filter(a => a.type === 'playUpgrade')
    expect(ups).toContainEqual({ type: 'playUpgrade', handIndex: 0, targetInstanceId: 'u1' })
    expect(ups).toContainEqual({ type: 'playUpgrade', handIndex: 0, targetInstanceId: 'e1' })
    expect(ups).toHaveLength(2)
  })

  it('does not offer playUpgrade when unaffordable', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ cost: 3 }) },
      players: {
        player: player({ hand: ['TST_UP'], resources: ready(1), units: [unit('u1', 'TST_U1')] }),
        opponent: player(),
      },
    })
    expect(legalMoves(s).some(a => a.type === 'playUpgrade')).toBe(false)
  })

  it('does not offer playUpgrade with no units in play', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ cost: 1 }) },
      players: {
        player: player({ hand: ['TST_UP'], resources: ready(3) }),
        opponent: player(),
      },
    })
    expect(legalMoves(s).some(a => a.type === 'playUpgrade')).toBe(false)
  })
})

describe('playing upgrades — resolution', () => {
  it('attaches the upgrade to the chosen unit, pays the cost, and removes it from hand', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ cost: 1, power: 2, hp: 2 }) },
      players: {
        player: player({ hand: ['TST_UP'], resources: ready(2), units: [unit('u1', 'TST_U1')] }),
        opponent: player(),
      },
    })
    const next = resolve(s, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'u1' })
    const u = next.players.player.units.find(x => x.instanceId === 'u1')!
    expect(u.upgrades).toEqual([att('TST_UP', 'player')])
    expect(next.players.player.hand).toEqual([])
    expect(next.players.player.resources.filter(r => r.exhausted)).toHaveLength(1)
  })

  it('can attach an upgrade to an enemy unit (owned by the player who played it)', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ cost: 1 }) },
      players: {
        player: player({ hand: ['TST_UP'], resources: ready(2) }),
        opponent: player({ units: [unit('e1', 'TST_U2')] }),
      },
    })
    const next = resolve(s, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'e1' })
    expect(next.players.opponent.units[0].upgrades).toEqual([att('TST_UP', 'player')])
  })
})

describe('upgrade lifecycle', () => {
  it('sends a defeated unit’s self-owned card-upgrade to that owner’s discard', () => {
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ power: 0, hp: 0 }) },
      players: {
        player: player({ units: [unit('u1', 'TST_U3')] }), // 5/1 attacker
        opponent: player({ units: [unit('e1', 'TST_U1', { upgrades: [att('TST_UP', 'opponent')] })] }), // 3/4 + upgrade
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } })
    expect(next.players.opponent.units).toHaveLength(0) // 5 power ≥ 4 HP
    expect(next.players.opponent.discard).toContain('TST_UP')
    expect(next.players.opponent.discard).toContain('TST_U1')
  })

  it('returns an enemy-attached upgrade to its OWNER’s discard, not the controller’s', () => {
    // The player owns an upgrade attached to an enemy unit; when that unit dies the
    // upgrade returns to the player's discard, the unit card to the opponent's.
    const s = state({
      cards: { ...CARDS, TST_UP: UPGRADE({ power: 0, hp: 0 }) },
      players: {
        player: player({ units: [unit('u1', 'TST_U3')] }), // 5/1 attacker
        opponent: player({ units: [unit('e1', 'TST_U1', { upgrades: [att('TST_UP', 'player')] })] }),
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } })
    expect(next.players.player.discard).toContain('TST_UP') // owner gets it back
    expect(next.players.opponent.discard).not.toContain('TST_UP') // not the controller
    expect(next.players.opponent.discard).toContain('TST_U1') // the unit card → its owner
  })
})

describe('token upgrades', () => {
  it('Experience gives +1/+1', () => {
    const s = state()
    const u = unit('u1', 'TST_U1', { upgrades: [att(TOKEN_EXPERIENCE)] }) // 3/4 → 4/5
    expect(effectivePower(s, u)).toBe(4)
    expect(effectiveHp(s, u)).toBe(5)
  })

  it('Shield prevents one instance of combat damage and is then consumed', () => {
    const s = state({
      players: {
        player: player({ units: [unit('u1', 'TST_U3')] }), // 5/1 attacker
        opponent: player({ units: [unit('e1', 'TST_U1', { upgrades: [att(TOKEN_SHIELD)] })] }), // 3/4 + shield
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } })
    const e1 = next.players.opponent.units.find(u => u.instanceId === 'e1')
    expect(e1).toBeDefined() // damage prevented → survives
    expect(e1!.damage).toBe(0)
    expect(hasUpgrade(e1!, TOKEN_SHIELD)).toBe(false) // shield consumed
    expect(next.players.player.units).toHaveLength(0) // counter still defeats the 5/1 attacker
  })

  it('Advantage boosts the unit’s next attack and is then removed', () => {
    const s = state({
      players: {
        player: player({ units: [unit('u1', 'TST_U2', { upgrades: [att(TOKEN_ADVANTAGE)] })] }), // 2/2 + adv
        opponent: player(),
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'base' } })
    expect(next.players.opponent.base.damage).toBe(3) // 2 power + 1 advantage
    expect(hasUpgrade(next.players.player.units[0], TOKEN_ADVANTAGE)).toBe(false)
  })

  it('removes ALL Advantage tokens on the unit’s first attack (each gave +1/0)', () => {
    const s = state({
      players: {
        player: player({ units: [unit('u1', 'TST_U2', { upgrades: [att(TOKEN_ADVANTAGE), att(TOKEN_ADVANTAGE)] })] }), // 2/2 + 2 adv
        opponent: player(),
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'base' } })
    expect(next.players.opponent.base.damage).toBe(4) // 2 power + 2 advantage
    expect(next.players.player.units[0].upgrades.filter(a => a.cardId === TOKEN_ADVANTAGE)).toHaveLength(0) // both removed
  })

  it('Advantage boosts a defending unit’s counterattack, then is removed', () => {
    const s = state({
      players: {
        player: player({ units: [unit('u1', 'TST_U4')] }), // 1/9 attacker (survives)
        opponent: player({ units: [unit('e1', 'TST_U1', { upgrades: [att(TOKEN_ADVANTAGE)] })] }), // 3/4 + adv
      },
    })
    const next = resolve(s, { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } })
    expect(next.players.player.units.find(u => u.instanceId === 'u1')!.damage).toBe(4) // 3 + 1 advantage
    expect(hasUpgrade(next.players.opponent.units.find(u => u.instanceId === 'e1')!, TOKEN_ADVANTAGE)).toBe(false)
  })
})

describe('unique upgrade rule', () => {
  const cards = {
    ...CARDS,
    UNIQ: card({ id: 'UNIQ', type: 'upgrade', cost: 1, power: 1, hp: 1, unique: true }),
    COMMON: card({ id: 'COMMON', type: 'upgrade', cost: 1, power: 1, hp: 1, unique: false }),
  }

  it('playing a second copy of a unique upgrade forces you to defeat one (your choice)', () => {
    const s = state({
      cards,
      players: {
        player: player({ hand: ['UNIQ'], resources: ready(2), units: [unit('u1', 'TST_U1', { upgrades: [{ cardId: 'UNIQ', owner: 'player' }] })] }),
        opponent: player(),
      },
    })
    const played = resolve(s, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'u1' })
    expect(played.pendingChoices?.[0]).toMatchObject({ kind: 'selectUniqueToDefeat', cardId: 'UNIQ' })
    expect(played.pendingChoices![0]).toHaveProperty('candidates')
    expect(played.activePlayer).toBe('player') // holds for the choice — no skip
    expect(legalMoves(played).some(a => a.type === 'skipTrigger')).toBe(false)

    const done = resolve(played, { type: 'acceptChoice', choiceId: played.pendingChoices![0].id, optionIndex: 0 })
    expect(done.players.player.units.find(u => u.instanceId === 'u1')!.upgrades.filter(a => a.cardId === 'UNIQ')).toHaveLength(1)
    expect(done.players.player.discard).toContain('UNIQ')
    expect(done.pendingChoices).toBeUndefined()
    expect(done.activePlayer).toBe('opponent')
  })

  it('no conflict for a non-unique upgrade, or a first copy', () => {
    const nonUnique = state({
      cards,
      players: { player: player({ hand: ['COMMON'], resources: ready(2), units: [unit('u1', 'TST_U1', { upgrades: [{ cardId: 'COMMON', owner: 'player' }] })] }), opponent: player() },
    })
    expect(resolve(nonUnique, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'u1' }).pendingChoices).toBeUndefined()

    const first = state({ cards, players: { player: player({ hand: ['UNIQ'], resources: ready(2), units: [unit('u1', 'TST_U1')] }), opponent: player() } })
    expect(resolve(first, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'u1' }).pendingChoices).toBeUndefined()
  })

  it('the rule is per-player — the opponent controlling a copy does not conflict with yours', () => {
    const s = state({
      cards,
      players: {
        player: player({ hand: ['UNIQ'], resources: ready(2), units: [unit('u1', 'TST_U1')] }),
        opponent: player({ units: [unit('e1', 'TST_U1', { upgrades: [{ cardId: 'UNIQ', owner: 'opponent' }] })] }),
      },
    })
    const played = resolve(s, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'u1' })
    expect(played.pendingChoices).toBeUndefined() // each player controls one copy — fine
  })
})

describe('unique unit rule', () => {
  const cards = {
    ...CARDS,
    UNIQ_UNIT: card({ id: 'UNIQ_UNIT', type: 'unit', arena: 'ground', cost: 2, power: 2, hp: 2, unique: true }),
    COMMON_UNIT: card({ id: 'COMMON_UNIT', type: 'unit', arena: 'ground', cost: 2, power: 2, hp: 2, unique: false }),
  }

  it('playing a second copy of a unique unit forces you to defeat one (your choice)', () => {
    const s = state({
      cards,
      players: {
        player: player({ hand: ['UNIQ_UNIT'], resources: ready(2), units: [unit('u1', 'UNIQ_UNIT')] }),
        opponent: player(),
      },
    })
    const played = resolve(s, { type: 'playUnit', handIndex: 0 })
    expect(played.pendingChoices?.[0]).toMatchObject({ kind: 'selectUniqueUnitToDefeat', cardId: 'UNIQ_UNIT' })
    expect(played.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(2) // both in play until resolved
    expect(played.activePlayer).toBe('player') // holds for the choice — mandatory, no skip
    expect(legalMoves(played).some(a => a.type === 'skipTrigger')).toBe(false)

    const choiceId = played.pendingChoices![0].id
    const target = (played.pendingChoices![0] as { candidates: string[] }).candidates[0]
    const done = resolve(played, { type: 'acceptChoice', choiceId, targetInstanceId: target })
    expect(done.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(1)
    expect(done.players.player.discard).toContain('UNIQ_UNIT')
    expect(done.pendingChoices ?? []).toHaveLength(0)
    expect(done.activePlayer).toBe('opponent')
  })

  it('no conflict for a non-unique unit, or a first copy', () => {
    const nonUnique = state({
      cards,
      players: { player: player({ hand: ['COMMON_UNIT'], resources: ready(2), units: [unit('u1', 'COMMON_UNIT')] }), opponent: player() },
    })
    expect(resolve(nonUnique, { type: 'playUnit', handIndex: 0 }).pendingChoices ?? []).toHaveLength(0)

    const first = state({ cards, players: { player: player({ hand: ['UNIQ_UNIT'], resources: ready(2), units: [] }), opponent: player() } })
    expect(resolve(first, { type: 'playUnit', handIndex: 0 }).pendingChoices ?? []).toHaveLength(0)
  })

  it('is per-player — the opponent controlling a copy does not conflict with yours', () => {
    const s = state({
      cards,
      players: {
        player: player({ hand: ['UNIQ_UNIT'], resources: ready(2), units: [] }),
        opponent: player({ units: [unit('e1', 'UNIQ_UNIT')] }),
      },
    })
    expect(resolve(s, { type: 'playUnit', handIndex: 0 }).pendingChoices ?? []).toHaveLength(0)
  })

  it('re-checks for 3+ copies until only one remains', () => {
    const s = state({
      cards,
      players: {
        player: player({ hand: ['UNIQ_UNIT'], resources: ready(2), units: [unit('u1', 'UNIQ_UNIT'), unit('u2', 'UNIQ_UNIT')] }),
        opponent: player(),
      },
    })
    const played = resolve(s, { type: 'playUnit', handIndex: 0 })
    expect(played.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(3)
    // Defeat one → still two copies → another mandatory choice.
    const first = resolve(played, {
      type: 'acceptChoice',
      choiceId: played.pendingChoices![0].id,
      targetInstanceId: (played.pendingChoices![0] as { candidates: string[] }).candidates[0],
    })
    expect(first.pendingChoices?.[0]).toMatchObject({ kind: 'selectUniqueUnitToDefeat', cardId: 'UNIQ_UNIT' })
    // Defeat a second → down to one, choice drains.
    const second = resolve(first, {
      type: 'acceptChoice',
      choiceId: first.pendingChoices![0].id,
      targetInstanceId: (first.pendingChoices![0] as { candidates: string[] }).candidates[0],
    })
    expect(second.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(1)
    expect(second.pendingChoices ?? []).toHaveLength(0)
  })

  const uniqueChoices = (s: GameState) => (s.pendingChoices ?? []).filter(c => c.kind === 'selectUniqueUnitToDefeat')

  it('a copy released from capture beside another forces the same choice', () => {
    const s = state({
      cards,
      players: {
        player: player({ units: [unit('u1', 'UNIQ_UNIT'), unit('a1', 'TST_U1', { exhausted: false })] }),
        opponent: player({ units: [unit('g1', 'COMMON_UNIT', { captured: [{ cardId: 'UNIQ_UNIT', owner: 'player' }] })] }),
      },
    })
    const attacked = resolve(s, { type: 'attack', attackerId: 'a1', target: { kind: 'unit', instanceId: 'g1' } })
    expect(attacked.players.opponent.units.some(u => u.instanceId === 'g1')).toBe(false) // the guardian fell
    expect(attacked.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(2)
    expect(uniqueChoices(attacked)).toHaveLength(1)
    expect(uniqueChoices(attacked)[0]).toMatchObject({ controller: 'player', cardId: 'UNIQ_UNIT' })
    expect(attacked.activePlayer).toBe('player') // the player answers before the turn passes

    const choice = uniqueChoices(attacked)[0] as { id: string; candidates: string[] }
    const done = resolve(attacked, { type: 'acceptChoice', choiceId: choice.id, targetInstanceId: choice.candidates[1] })
    expect(done.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(1)
    expect(done.pendingChoices ?? []).toHaveLength(0)
    expect(done.activePlayer).toBe('opponent')
  })

  it('a copy coming back under its owner\'s control beside another forces the same choice', () => {
    // The opponent held the player's copy until a unit that has left play left (Grand Moff Tarkin).
    const s = state({
      cards,
      players: {
        player: player({ units: [unit('u1', 'UNIQ_UNIT')] }),
        opponent: player({ units: [unit('x1', 'UNIQ_UNIT', { owner: 'player', controlUntil: 'gone' })] }),
      },
    })
    const next = resolve(s, { type: 'pass' })
    expect(next.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(2)
    expect(uniqueChoices(next)).toHaveLength(1)
    expect(uniqueChoices(next)[0]).toMatchObject({ controller: 'player', cardId: 'UNIQ_UNIT' })
  })

  it('playing a second copy raises the choice once, not once per check', () => {
    const s = state({
      cards,
      players: { player: player({ hand: ['UNIQ_UNIT'], resources: ready(2), units: [unit('u1', 'UNIQ_UNIT')] }), opponent: player() },
    })
    expect(uniqueChoices(resolve(s, { type: 'playUnit', handIndex: 0 }))).toHaveLength(1)
  })
})

describe('the unique rule counts a Pilot as a unit and as an upgrade together', () => {
  const cards = {
    ...CARDS,
    UNIQ_PILOT: card({ id: 'UNIQ_PILOT', type: 'unit', arena: 'ground', cost: 2, power: 2, hp: 2, unique: true, traits: ['PILOT'], piloting: { cost: 1, aspects: [] }, upgradePower: 1, upgradeHp: 1 }),
    VEH: card({ id: 'VEH', type: 'unit', arena: 'space', cost: 3, power: 3, hp: 3, traits: ['VEHICLE'] }),
  }
  const pilotOn = (host: string, owner: PlayerId = 'player') => unit(host, 'VEH', { arena: 'space', upgrades: [{ cardId: 'UNIQ_PILOT', owner, unitCard: true }] })
  type MixedChoice = { id: string; kind: string; controller: PlayerId; candidates: string[]; upgradeCandidates?: { unitId: string; upgradeIndex: number }[] }
  const front = (s: GameState) => s.pendingChoices?.[0] as MixedChoice | undefined

  it('playing the Pilot as an upgrade while its unit copy is in play asks which to defeat', () => {
    const s = state({
      cards,
      players: { player: player({ hand: ['UNIQ_PILOT'], resources: ready(2), units: [unit('p1', 'UNIQ_PILOT'), unit('v1', 'VEH', { arena: 'space' })] }), opponent: player() },
    })
    const played = resolve(s, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'v1', piloting: true })
    expect(played.players.player.units.find(u => u.instanceId === 'v1')!.upgrades.map(u => u.cardId)).toEqual(['UNIQ_PILOT'])
    expect(front(played)).toMatchObject({ kind: 'selectUniqueUnitToDefeat', controller: 'player', cardId: 'UNIQ_PILOT', candidates: ['p1'], upgradeCandidates: [{ unitId: 'v1', upgradeIndex: 0 }] })
    // Both copies are on offer: the unit on the board, the upgrade by index.
    const moves = legalMoves(played).filter(m => 'choiceId' in m && m.choiceId === front(played)!.id)
    expect(moves).toEqual([
      { type: 'acceptChoice', choiceId: front(played)!.id, targetInstanceId: 'p1' },
      { type: 'acceptChoice', choiceId: front(played)!.id, optionIndex: 0 },
    ])
    // Defeating the upgrade copy leaves the unit and the Vehicle.
    const done = resolve(played, { type: 'acceptChoice', choiceId: front(played)!.id, optionIndex: 0 })
    expect(done.players.player.units.map(u => u.instanceId)).toEqual(['p1', 'v1'])
    expect(done.players.player.units.find(u => u.instanceId === 'v1')!.upgrades).toEqual([])
    expect(done.players.player.discard).toContain('UNIQ_PILOT')
    expect(done.pendingChoices ?? []).toHaveLength(0)
  })

  it('playing the unit while the Pilot is attached as an upgrade asks too, and the unit can go', () => {
    const s = state({
      cards,
      players: { player: player({ hand: ['UNIQ_PILOT'], resources: ready(2), units: [pilotOn('v1')] }), opponent: player() },
    })
    const played = resolve(s, { type: 'playUnit', handIndex: 0 })
    const c = front(played)!
    expect(c).toMatchObject({ kind: 'selectUniqueUnitToDefeat', cardId: 'UNIQ_PILOT', upgradeCandidates: [{ unitId: 'v1', upgradeIndex: 0 }] })
    expect(c.candidates).toHaveLength(1)
    const done = resolve(played, { type: 'acceptChoice', choiceId: c.id, targetInstanceId: c.candidates[0] })
    expect(done.players.player.units.map(u => u.instanceId)).toEqual(['v1'])
    expect(done.players.player.units[0].upgrades.map(u => u.cardId)).toEqual(['UNIQ_PILOT'])
  })

  it('is per player: the opponent\'s Pilot upgrade does not conflict with your unit copy', () => {
    const s = state({
      cards,
      players: { player: player({ hand: ['UNIQ_PILOT'], resources: ready(2) }), opponent: player({ units: [pilotOn('e1', 'opponent')] }) },
    })
    expect(resolve(s, { type: 'playUnit', handIndex: 0 }).pendingChoices ?? []).toHaveLength(0)
  })

  it('two upgrade copies and no unit copy keep the upgrade picker', () => {
    const s = state({
      cards,
      players: { player: player({ hand: ['UNIQ_PILOT'], resources: ready(2), units: [pilotOn('v1'), unit('v2', 'VEH', { arena: 'space' })] }), opponent: player() },
    })
    const played = resolve(s, { type: 'playUpgrade', handIndex: 0, targetInstanceId: 'v2', piloting: true })
    expect(front(played)).toMatchObject({ kind: 'selectUniqueToDefeat', cardId: 'UNIQ_PILOT' })
  })
})

describe('the unique rule is the next thing answered', () => {
  // A choice another ability raises in the same step: the unique defeat must come before it.
  const ask = (id: string, controller: PlayerId): PendingChoice =>
    ({ kind: 'opponentGivesAdvantage', id, controller, count: 1, targets: [] })
  registerCard('TST_WD_ASK', { abilities: [{ trigger: 'whenDefeated', description: 'ask', effect: (s, ctx) => pushChoice(s, ask('wd-ask', ctx.owner)) }] })
  registerCard('TST_RG_ASK', { abilities: [{ trigger: 'whenRegroupStarts', description: 'ask', effect: (s, ctx) => pushChoice(s, ask('rg-ask', ctx.owner)) }] })
  const cards = {
    ...CARDS,
    UNIQ_UNIT: card({ id: 'UNIQ_UNIT', type: 'unit', arena: 'ground', cost: 2, power: 2, hp: 2, unique: true }),
    UNIQ_TWO: card({ id: 'UNIQ_TWO', type: 'unit', arena: 'ground', cost: 2, power: 2, hp: 2, unique: true }),
    UNQ_UPG: card({ id: 'UNQ_UPG', type: 'upgrade', cost: 2, power: 1, hp: 1, unique: true }),
    TST_WD_ASK: card({ id: 'TST_WD_ASK', type: 'unit', arena: 'ground', cost: 2, power: 0, hp: 2 }),
    TST_RG_ASK: card({ id: 'TST_RG_ASK', type: 'unit', arena: 'ground', cost: 2, power: 0, hp: 2 }),
    SOR_224: card({ id: 'SOR_224', type: 'event', cost: 6 }), // Change of Heart
    SHD_077: card({ id: 'SHD_077', type: 'event', cost: 3 }), // Evidence of the Crime
  }
  const kinds = (s: GameState) => (s.pendingChoices ?? []).map(c => ('cardId' in c && c.kind.startsWith('selectUnique') ? `${c.kind}:${c.cardId}` : c.kind))
  const answerUnique = (s: GameState): GameState => {
    const c = s.pendingChoices![0] as { id: string; candidates: string[] }
    return resolve(s, { type: 'acceptChoice', choiceId: c.id, targetInstanceId: c.candidates[c.candidates.length - 1] })
  }

  it('two copies rescued mid-attack are each settled before the guardian\'s When Defeated choice', () => {
    const s = state({
      cards,
      players: {
        player: player({ units: [unit('u1', 'UNIQ_UNIT'), unit('u2', 'UNIQ_TWO'), unit('a1', 'TST_U1', { exhausted: false })] }),
        opponent: player({ units: [unit('g1', 'TST_WD_ASK', { captured: [{ cardId: 'UNIQ_UNIT', owner: 'player' }, { cardId: 'UNIQ_TWO', owner: 'player' }] })] }),
      },
    })
    const attacked = resolve(s, { type: 'attack', attackerId: 'a1', target: { kind: 'unit', instanceId: 'g1' } })
    expect(kinds(attacked)).toEqual(['selectUniqueUnitToDefeat:UNIQ_UNIT', 'selectUniqueUnitToDefeat:UNIQ_TWO', 'opponentGivesAdvantage'])
    expect(attacked.activePlayer).toBe('player')
    const once = answerUnique(attacked)
    expect(kinds(once)).toEqual(['selectUniqueUnitToDefeat:UNIQ_TWO', 'opponentGivesAdvantage'])
    const twice = answerUnique(once)
    expect(kinds(twice)).toEqual(['opponentGivesAdvantage'])
    expect(twice.activePlayer).toBe('opponent') // their When Defeated, answered once the defeats are done
  })

  it('a stolen copy handed back at regroup is settled before a "when the regroup phase starts" choice', () => {
    const s = state({
      cards,
      consecutivePasses: 1,
      players: {
        player: player({ units: [unit('u1', 'UNIQ_UNIT'), unit('r1', 'TST_RG_ASK')] }),
        opponent: player({ units: [unit('x1', 'UNIQ_UNIT', { owner: 'player' })] }),
      },
    })
    const regroup = resolve(s, { type: 'pass' })
    expect(regroup.phase).toBe('regroup')
    expect(regroup.players.player.units.filter(u => u.cardId === 'UNIQ_UNIT')).toHaveLength(2)
    expect(kinds(regroup)[0]).toBe('selectUniqueUnitToDefeat:UNIQ_UNIT')
    expect(regroup.activePlayer).toBe('player')
    // Both are the player's, and only the defeat is on offer until it is answered.
    const uniqueId = regroup.pendingChoices![0].id
    expect(legalMoves(regroup).every(m => 'choiceId' in m && m.choiceId === uniqueId)).toBe(true)
    expect(kinds(answerUnique(regroup))).toEqual(['opponentGivesAdvantage'])
  })

  it('stealing a unique unit whose title you already control asks at once', () => {
    let s = state({
      cards,
      players: {
        player: player({ hand: ['SOR_224'], resources: ready(6), units: [unit('u1', 'UNIQ_UNIT')] }),
        opponent: player({ units: [unit('e1', 'UNIQ_UNIT')] }),
      },
    })
    s = resolve(s, { type: 'playEvent', handIndex: 0 })
    s = resolve(s, { type: 'acceptChoice', choiceId: s.pendingChoices![0].id, targetInstanceId: 'e1' })
    expect(s.players.player.units.map(u => u.instanceId)).toEqual(['u1', 'e1'])
    expect(s.pendingChoices?.[0]).toMatchObject({ kind: 'selectUniqueUnitToDefeat', controller: 'player', candidates: ['u1', 'e1'] })
  })

  it('taking control of a unique upgrade whose title you already control asks at once (Evidence of the Crime)', () => {
    let s = state({
      cards,
      players: {
        player: player({ hand: ['SHD_077'], resources: ready(3), units: [unit('m', 'TST_U4', { upgrades: [{ cardId: 'UNQ_UPG', owner: 'player' }] })] }),
        opponent: player({ units: [unit('e', 'TST_U4', { upgrades: [{ cardId: 'UNQ_UPG', owner: 'opponent' }] })] }),
      },
    })
    s = resolve(s, { type: 'playEvent', handIndex: 0 })
    const take = s.pendingChoices![0] as { id: string; candidates: { unitId: string }[] }
    s = resolve(s, { type: 'acceptChoice', choiceId: take.id, optionIndex: take.candidates.findIndex(c => c.unitId === 'e') })
    s = resolve(s, { type: 'acceptChoice', choiceId: s.pendingChoices![0].id, targetInstanceId: 'm' })
    expect(s.players.player.units[0].upgrades).toEqual([{ cardId: 'UNQ_UPG', owner: 'player' }, { cardId: 'UNQ_UPG', owner: 'player' }])
    expect(s.pendingChoices?.[0]).toMatchObject({ kind: 'selectUniqueToDefeat', controller: 'player', cardId: 'UNQ_UPG' })
  })
})
