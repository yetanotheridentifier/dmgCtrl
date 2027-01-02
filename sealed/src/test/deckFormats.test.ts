import { describe, it, expect } from 'vitest'
import { buildFormatDecks } from '../bench/coverageDecks'
import { DECK_FORMATS, FORMATS, formatPool, type DeckFormat } from '../bench/formats'
import { benchDeckSet } from '../bench/decks'
import { runSweep } from '../bench/sweep'
import { poolFor, SEALED_SET_CODES, SET_CODES } from '../bench/setPools'
import { cardId, type SwuCard } from '../data/cards'
import { REPRINTS, reprintCanonicalId } from '../data/reprints'
import { openChaosPool } from '../deckgen/packs'
import { cardIdentity, constructedRules, copyLimit, deckReport } from '../deckgen/rules'
import type { ParsedDeck } from '../utils/parseProtectThePod'

/**
 * Formats whose decks mix sets: Premier and Eternal (constructed) and chaos sealed. What they need
 * beyond a one-set sealed deck is a copy limit by card rather than by id, set legality, and a deck
 * shape of their own.
 */
const EVERY_CARD = poolFor(SET_CODES)
const rowsById = new Map(EVERY_CARD.map(c => [cardId(c.Set, c.Number), c]))
const indexed = (pool: SwuCard[]) => new Map(pool.map(c => [cardId(c.Set, c.Number), c]))
const size = (deck: ParsedDeck): number => deck.cards.reduce((n, e) => n + e.count, 0)

describe('card identity across printings', () => {
  it('is shared by every printing the reprint table names', () => {
    for (const { canonical, printings } of REPRINTS) {
      for (const id of printings) expect(cardIdentity(rowsById.get(id)!), id).toBe(cardIdentity(rowsById.get(canonical)!))
    }
  })

  it('joins only cards that are the same card: every card sharing one has the same cost and stats', () => {
    const seen = new Map<string, SwuCard>()
    for (const card of EVERY_CARD) {
      const first = seen.get(cardIdentity(card))
      if (!first) { seen.set(cardIdentity(card), card); continue }
      const stats = (c: SwuCard) => [c.Cost, c.Type === 'Upgrade' || c.Type === 'Event' ? '' : `${c.Power}/${c.HP}`, [...(c.Aspects ?? [])].sort().join()]
      const ids = [first, card].map(c => cardId(c.Set, c.Number))
      // Listed wrongly by the source and corrected in the engine.
      if (ids.includes('SHD_085')) continue
      expect(stats(card), ids.join(' and ')).toEqual(stats(first))
    }
  })

  it('joins a vanilla reprint, which the reprint table leaves out', () => {
    expect(reprintCanonicalId('SOR_237')).toBeUndefined()
    expect(cardIdentity(rowsById.get('SOR_237')!)).toBe(cardIdentity(rowsById.get('LAW_253')!))
  })
})

describe('format set pools', () => {
  it('draws Premier on the rotation and the out-of-cycle sets legal in it, and Eternal on every set', () => {
    expect(FORMATS.premier.sets).toEqual(['HMW', 'ASH', 'LAW', 'SEC', 'LOF', 'JTL', 'IC27', 'IBH'])
    expect(FORMATS.eternal.sets).toEqual(SET_CODES)
    expect(FORMATS.chaos.sets).toEqual(SEALED_SET_CODES)
  })

  it.each(DECK_FORMATS.filter(f => f !== 'sealed'))('%s holds each card once, under the id the engine implements', format => {
    const pool = formatPool(format)
    expect(new Set(pool.map(cardIdentity)).size).toBe(pool.length)
    expect(new Set(pool.map(c => cardId(c.Set, c.Number))).size).toBe(pool.length)
    for (const c of pool) expect(reprintCanonicalId(cardId(c.Set, c.Number))).toBeUndefined()
    const printed = new Set(poolFor(FORMATS[format].sets).map(cardIdentity))
    expect(new Set(pool.map(cardIdentity))).toEqual(printed)
  })
})

describe('constructed legality', () => {
  const rules = constructedRules(FORMATS.premier.isLegal)
  const report = (cards: ParsedDeck['cards'], leader = 'ASH_001') =>
    deckReport({ name: 't', leader, base: 'ASH_019', cards }, rowsById, { rules }).violations

  it('asks for 50 cards, moved by a base that changes the size', () => {
    expect(report([])).toContain('size 0 != 50')
    const onVault = deckReport({ name: 't', leader: 'ASH_001', base: 'JTL_024', cards: [] }, rowsById, { rules })
    expect(onVault.violations).toContain('size 0 != 60')
  })

  it('counts copies across printings', () => {
    const over = (cards: ParsedDeck['cards']) => report(cards).filter(v => v.includes('copies'))
    expect(over([{ id: 'LAW_253', count: 3 }])).toEqual([])
    expect(over([{ id: 'LAW_253', count: 2 }, { id: 'SOR_237', count: 2 }])).toHaveLength(1)
    expect(over([{ id: 'SEC_258', count: 2 }, { id: 'ASH_258', count: 2 }])).toHaveLength(1)
  })

  it('allows the copies a card prints for itself', () => {
    expect(copyLimit(rowsById.get('JTL_256')!)).toBe(15)
    expect(copyLimit(rowsById.get('LAW_253')!)).toBe(3)
  })

  it('refuses a card, leader or base of no legal set, and takes a retired printing of a legal card', () => {
    const illegal = (cards: ParsedDeck['cards'], leader?: string) => report(cards, leader).filter(v => v.includes('not legal'))
    expect(illegal([{ id: 'SOR_237', count: 1 }])).toEqual([])
    expect(illegal([{ id: 'SHD_159', count: 1 }])).toEqual(['SHD_159 is not legal in the format'])
    expect(illegal([], 'SOR_005')).toEqual(['SOR_005 is not legal in the format'])
  })
})

describe.each(['premier', 'eternal'] as const)('%s coverage decks', format => {
  const { decks, uncovered } = buildFormatDecks(format, 1)
  const pool = formatPool(format)
  const byId = indexed(pool)

  it('covers every card of the format', () => {
    expect(uncovered).toEqual([])
  })

  it('builds only legal decks of the constructed shape', () => {
    for (const deck of decks) expect(deckReport(deck, byId, { rules: FORMATS[format].rules }).violations, deck.name).toEqual([])
  })

  it('mixes sets in a deck, and plays several copies of most cards', () => {
    for (const deck of decks) expect(new Set(deck.cards.map(e => e.id.split('_')[0])).size, deck.name).toBeGreaterThan(1)
    const copies = decks.reduce((n, d) => n + size(d), 0) / decks.reduce((n, d) => n + d.cards.length, 0)
    expect(copies).toBeGreaterThan(1.8)
  })
}, 120_000)

describe('chaos sealed', () => {
  const sets = FORMATS.chaos.sets.map(code => poolFor([code]))

  it('opens each pack from a different set, a named leader in its own', () => {
    const leader = sets[3].find(c => c.Type === 'Leader')!
    for (const seed of [1, 2, 3]) {
      expect(new Set(openChaosPool(sets, seed).map(c => c.Set)).size).toBe(6)
      const pool = openChaosPool(sets, seed, { leader })
      expect(pool).toContain(leader)
      expect(new Set(pool.map(c => c.Set)).size).toBe(6)
    }
    expect(openChaosPool(sets, 1)).toEqual(openChaosPool(sets, 1))
    expect(openChaosPool(sets, 1)).not.toEqual(openChaosPool(sets, 2))
  })

  it('builds a full deck for every leader, each from several sets', () => {
    const { decks } = buildFormatDecks('chaos', 1)
    const byId = indexed(formatPool('chaos'))
    const leaders = formatPool('chaos').filter(c => c.Type === 'Leader').map(c => cardId(c.Set, c.Number))
    expect(decks.map(d => d.leader).sort()).toEqual(leaders.sort())
    for (const deck of decks) {
      expect(deckReport(deck, byId, { fromPool: true }).violations, deck.name).toEqual([])
      expect(new Set(deck.cards.map(e => e.id.split('_')[0])).size, deck.name).toBeGreaterThan(1)
    }
  }, 60_000)
})

describe('runSweep under a format', () => {
  it.each(['premier', 'chaos'] satisfies DeckFormat[])('plays %s decks and names the format', format => {
    const report = runSweep({ gamesPerDeck: 1, seeds: [5], format })
    expect(report.format).toBe(format)
    expect(report.sets).toEqual(FORMATS[format].sets)
    expect(report.completed + report.dropped).toBe(report.decks)
    expect(report.cardsPlayed).toBeGreaterThan(0)
  }, 120_000)

  it('is sealed when no format is named', () => {
    expect(runSweep({ gamesPerDeck: 1, seeds: [5] }).format).toBe('sealed')
  })
})

describe('reprints in a pool comparison', () => {
  // IC27's packs hold no base at all, so both of its decks are built on a base no pool opened.
  it.each(['SHD', 'IC27'])('play as the card the engine implements (%s)', set => {
    const { decks, cardDb } = benchDeckSet('pool-built', 1, set)
    for (const { player, opponent } of decks) {
      for (const deck of [player, opponent]) {
        for (const id of [deck.leader, deck.base, ...deck.cards.map(e => e.id)]) {
          expect(reprintCanonicalId(id), id).toBeUndefined()
          expect(cardDb[id], id).toBeDefined()
        }
      }
    }
  })
})
