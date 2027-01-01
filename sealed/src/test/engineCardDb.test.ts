import { describe, it, expect } from 'vitest'
import { normaliseCard, buildCardDb } from '../engine/cardDb'
import { cardId } from '../data/cards'
import type { SwuCard } from '../data/cards'
import { isFortify } from '../engine/types'
import { cardHasTrait } from '../engine/keywords'
import type { GameState } from '../engine/types'
import { UPGRADE_STAT_OVERRIDES } from '../engine/upgradeStatOverrides'
import { SET_CODES, poolFor } from '../bench/setPools'

const VADER_UNIT: SwuCard = {
  Set: 'SOR',
  Number: '086',
  Name: 'Darth Vader',
  Subtitle: 'Commanding the First Legion',
  Type: 'Unit',
  Arenas: ['Ground'],
  Cost: '7',
  Power: '5',
  HP: '7',
  Aspects: ['Aggression', 'Villainy'],
  Traits: ['FORCE', 'IMPERIAL', 'SITH'],
  Unique: true,
  FrontArt: 'https://cdn.swu-db.com/images/cards/SOR/086.png',
  FrontText: 'When Played: Deal 3 damage to a unit.',
}

describe('normaliseCard', () => {
  /** No rules meaning, but the AI's card valuation reads it (#393). */
  it('carries rarity through when the source has it, and omits it when it does not', () => {
    expect(normaliseCard({ ...VADER_UNIT, Rarity: 'Legendary' }).rarity).toBe('Legendary')
    expect(normaliseCard(VADER_UNIT).rarity).toBeUndefined()
  })

  it('normalises a unit card', () => {
    const card = normaliseCard(VADER_UNIT)
    expect(card).toEqual({
      id: 'SOR_086',
      name: 'Darth Vader',
      subtitle: 'Commanding the First Legion',
      type: 'unit',
      arena: 'ground',
      cost: 7,
      power: 5,
      hp: 7,
      aspects: ['Aggression', 'Villainy'],
      traits: ['FORCE', 'IMPERIAL', 'SITH'],
      keywords: [],
      unique: true,
      frontArt: 'https://cdn.swu-db.com/images/cards/SOR/086.png',
      text: 'When Played: Deal 3 damage to a unit.',
    })
  })

  it('omits frontArt when the payload has none', () => {
    const card = normaliseCard({ Set: 'SOR', Number: '001', Name: 'Artless', Type: 'Unit' })
    expect(card.frontArt).toBeUndefined()
  })

  it('carries ability text, and omits it when absent', () => {
    expect(normaliseCard(VADER_UNIT).text).toBe('When Played: Deal 3 damage to a unit.')
    expect(normaliseCard({ Set: 'SOR', Number: '001', Name: 'Vanilla', Type: 'Unit' }).text).toBeUndefined()
  })

  it('carries front and back art (leaders/bases are double-sided or landscape)', () => {
    const leader = normaliseCard({
      Set: 'SOR',
      Number: '010',
      Name: 'Darth Vader',
      Type: 'Leader',
      FrontArt: 'https://cdn.swu-db.com/images/cards/SOR/010.png',
      BackArt: 'https://cdn.swu-db.com/images/cards/SOR/010-b.png',
    })
    expect(leader.frontArt).toBe('https://cdn.swu-db.com/images/cards/SOR/010.png')
    expect(leader.backArt).toBe('https://cdn.swu-db.com/images/cards/SOR/010-b.png')
    expect(normaliseCard({ Set: 'SOR', Number: '001', Name: 'X', Type: 'Unit' }).backArt).toBeUndefined()
  })

  it('normalises a space unit arena', () => {
    const card = normaliseCard({ ...VADER_UNIT, Arenas: ['Space'] })
    expect(card.arena).toBe('space')
  })

  it('normalises a base card (HP, no arena)', () => {
    const card = normaliseCard({
      Set: 'SOR',
      Number: '029',
      Name: 'Tarkintown',
      Type: 'Base',
      HP: '30',
      Aspects: ['Aggression'],
    })
    expect(card.type).toBe('base')
    expect(card.hp).toBe(30)
    expect(card.arena).toBeUndefined()
    expect(card.cost).toBe(0)
  })

  it('normalises a leader card', () => {
    const card = normaliseCard({
      Set: 'SOR',
      Number: '010',
      Name: 'Darth Vader',
      Subtitle: 'Dark Lord of the Sith',
      Type: 'Leader',
      Cost: '7',
      Power: '5',
      HP: '8',
      Aspects: ['Aggression', 'Villainy'],
    })
    expect(card.type).toBe('leader')
    expect(card.cost).toBe(7)
  })

  it('normalises events and upgrades', () => {
    expect(normaliseCard({ Set: 'SOR', Number: '078', Name: 'Vanquish', Type: 'Event', Cost: '5' }).type).toBe('event')
    expect(normaliseCard({ Set: 'SOR', Number: '072', Name: 'Entrenched', Type: 'Upgrade', Cost: '2' }).type).toBe('upgrade')
  })

  it('defaults missing numerics to 0 and missing lists to empty', () => {
    const card = normaliseCard({ Set: 'SOR', Number: '001', Name: 'Mystery', Type: 'Unit' })
    expect(card.cost).toBe(0)
    expect(card.power).toBe(0)
    expect(card.hp).toBe(0)
    expect(card.aspects).toEqual([])
    expect(card.traits).toEqual([])
    expect(card.unique).toBe(false)
  })
})

describe('buildCardDb', () => {
  it('keys normalised cards by id (alongside the built-in token upgrades)', () => {
    const db = buildCardDb([VADER_UNIT, { ...VADER_UNIT, Number: '087', Name: 'Other' }])
    const deckIds = Object.keys(db).filter(id => !id.startsWith('TOKEN_'))
    expect(deckIds.sort()).toEqual(['SOR_086', 'SOR_087'])
    expect(db['SOR_086'].name).toBe('Darth Vader')
    // Token upgrades are always present so attached tokens resolve.
    expect(db['TOKEN_EXPERIENCE']).toBeDefined()
  })
})

/**
 * Printed modifiers for the HMW unit upgrades the source ships without Power/HP, read from the
 * publisher's card list (`admin.starwarsunlimited.com/api/card-list`, `upgradePower`/`upgradeHp`).
 */
const HMW_UPGRADE_STATS: [string, string, number, number][] = [
  ['038', 'Bestial Bond', 2, 2],
  ['097', 'Dire Prowess', 1, 1],
  ['127', "Chewbacca's Bowcaster", 3, 1],
  ['148', 'Local Support', 1, 3],
  ['190', 'Enraged', 1, 1],
  ['191', "Hunter's Instinct", 2, 1],
  ['235', 'Gaderffii Stick', 2, 1],
  ['236', 'Booma Ball', 2, 2],
  ['252', 'Villainous Ambition', 2, 0],
  ['264', 'Heroic Bravery', 0, 2],
  ['265', "Twi'lek Kalikori", 2, 2],
]

describe('upgrade stat overrides: printed modifiers the source omits', () => {
  it.each(HMW_UPGRADE_STATS)('HMW_%s %s is +%i/+%i', (number, name, power, hp) => {
    const source = poolFor(['HMW']).find(c => c.Number === number)!
    expect(source.Name).toBe(name)
    const c = normaliseCard(source)
    expect([c.power, c.hp]).toEqual([power, hp])
  })

  /**
   * Every unit upgrade's printed modifier comes from the source or from the override table, so none
   * plays as +0/+0 by default. A Fortify upgrade attaches to a base and prints no modifier.
   */
  it('covers every unit upgrade in every bundled set', () => {
    const uncovered = poolFor(SET_CODES)
      .filter(c => c.Type === 'Upgrade' && c.Power === undefined && c.HP === undefined)
      .filter(c => !isFortify(normaliseCard(c)))
      .map(c => cardId(c.Set, c.Number))
      .filter(id => !(id in UPGRADE_STAT_OVERRIDES))
    expect(uncovered).toEqual([])
  })

  it('has no row for a card the bundled sets do not hold', () => {
    const ids = new Set(poolFor(SET_CODES).map(c => cardId(c.Set, c.Number)))
    expect(Object.keys(UPGRADE_STAT_OVERRIDES).filter(id => !ids.has(id))).toEqual([])
  })

  it('fills in Power/HP the source omits (Bokken Saber ASH_180 → +1/+1)', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '180', Name: 'Bokken Saber', Type: 'Upgrade' })
    expect([c.power, c.hp]).toEqual([1, 1])
  })

  it('captures a negative modifier (Nowhere to Hide ASH_198 → -2/0)', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '198', Name: 'Nowhere to Hide', Type: 'Upgrade' })
    expect([c.power, c.hp]).toEqual([-2, 0])
  })

  it('The Way of the Mand\'alor (ASH_263) is +2/+0 — grants no HP', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '263', Name: "The Way of the Mand'alor", Type: 'Upgrade' })
    expect([c.power, c.hp]).toEqual([2, 0])
  })

  it('does not override once the source provides stats (auto-drops out)', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '180', Name: 'Bokken Saber', Type: 'Upgrade', Power: '5', HP: '5' })
    expect([c.power, c.hp]).toEqual([5, 5])
  })

  it('leaves a card with no override entry on its source stats', () => {
    const c = normaliseCard({ Set: 'SOR', Number: '072', Name: 'Entrenched', Type: 'Upgrade', Power: '3', HP: '3' })
    expect([c.power, c.hp]).toEqual([3, 3])
  })
})

describe('card data corrections — wrong source values overridden', () => {
  it('corrects the Nebulon-C Frigate (ASH_081) to the Space arena (source ships Ground)', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '081', Name: 'Nebulon-C Frigate', Type: 'Unit', Cost: '5', Power: '3', HP: '6', Arenas: ['Ground'] })
    expect(c.arena).toBe('space')
    expect(c.cost).toBe(5)
  })

  it('corrects Yellow Aces Bomber (ASH_253) to its printed 2 power (source ships 3)', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '253', Name: 'Yellow Aces Bomber', Type: 'Unit', Cost: '3', Power: '3', HP: '4', Arenas: ['Space'] })
    expect([c.power, c.hp]).toEqual([2, 4])
  })

  it('leaves cards without a correction entry on their source values', () => {
    const c = normaliseCard({ Set: 'ASH', Number: '999', Name: 'Uncorrected', Type: 'Unit', Cost: '4', Arenas: ['Ground'] })
    expect(c.cost).toBe(4)
    expect(c.arena).toBe('ground')
  })
})

describe('GameState schema', () => {
  it('is plain data — JSON round-trips without loss', () => {
    const state: GameState = {
      cards: buildCardDb([VADER_UNIT]),
      players: {
        player: {
          leader: { cardId: 'SOR_010', deployed: false, epicActionUsed: false, exhausted: false },
          base: { cardId: 'SOR_029', damage: 0 },
          hand: ['SOR_086'],
          deck: [],
          discard: [],
          resources: [{ cardId: 'SOR_100', exhausted: false }],
          units: [{ instanceId: 'u1', cardId: 'SOR_086', arena: 'ground', damage: 0, exhausted: true, isLeader: false, upgrades: [] }],
        },
        opponent: {
          leader: { cardId: 'SOR_005', deployed: false, epicActionUsed: false, exhausted: false },
          base: { cardId: 'SOR_020', damage: 3 },
          hand: [],
          deck: ['SOR_087'],
          discard: [],
          resources: [],
          units: [],
        },
      },
      initiative: 'player',
      initiativeTakenBy: null,
      activePlayer: 'player',
      phase: 'action',
      round: 1,
      consecutivePasses: 0,
      regroupResourced: { player: false, opponent: false },
      instanceCounter: 1,
      rngSeed: 42,
      setupStage: 'resource',
      winner: null,
    }

    expect(JSON.parse(JSON.stringify(state))).toEqual(state)
  })
})

/**
 * A base's location is its trait. Homeworlds prints it as one (TATOOINE); earlier sets print it only
 * as the subtitle and the source gives them no traits, yet "if you control a Tatooine base" counts
 * Jabba's Palace as surely as Tusken Camp.
 */
describe('base traits', () => {
  const bases = poolFor(SET_CODES).filter(c => c.Type === 'Base')

  it('every base in every bundled set carries its subtitle as a trait', () => {
    const missing = bases
      .filter(c => !normaliseCard(c).traits.some(t => t.toLowerCase() === c.Subtitle?.toLowerCase()))
      .map(c => `${cardId(c.Set, c.Number)} ${c.Subtitle}`)
    expect(missing).toEqual([])
  })

  it('counts the pre-Homeworlds Tatooine bases as Tatooine bases', () => {
    const db = buildCardDb(bases)
    const state = { cards: db } as unknown as GameState
    for (const id of ['SHD_026', 'JTL_030', 'IC27_012', 'ASH_026', 'LAW_020', 'LAW_023', 'HMW_026']) {
      expect(cardHasTrait(state, id, 'Tatooine'), id).toBe(true)
    }
  })

  it('keeps a printed trait as printed', () => {
    expect(normaliseCard(bases.find(c => c.Set === 'HMW' && c.Number === '026')!).traits).toEqual(['TATOOINE'])
  })
})
