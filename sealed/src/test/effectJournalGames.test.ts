import { describe, it, expect } from 'vitest'
import { buildCoverageDecks, buildFormatDecks } from '../bench/coverageDecks'
import { poolFor, SEALED_SET_CODES, SET_CODES } from '../bench/setPools'
import { engineDeck, sweepCardDb } from '../bench/sweep'
import { initGame } from '../engine/initGame'
import { legalMoves } from '../engine/legalMoves'
import { resolveRecorded } from '../engine/resolve'
import { seededRandom, seededShuffle } from '../engine/rng'
import '../engine/cardDefinitions' // side effect: registers card behaviours
import { expectJournalMatches } from './helpers/journalCheck'

/**
 * The journal against the board over random games with every deck of every sealed set, and the Eternal
 * decks for the sets too small for sealed, which between them play nearly every card: whatever a card does to a unit, a base or a discard pile, the journal says so.
 */
describe('the journal accounts for every change to the board, over every set', () => {
  const suites = [
    ...SEALED_SET_CODES.map(code => ({ name: code, pool: poolFor([code]), decks: () => buildCoverageDecks(poolFor([code]), 1).decks })),
    { name: 'eternal', pool: poolFor(SET_CODES), decks: () => buildFormatDecks('eternal', 1).decks },
  ]

  it.each(suites)('$name', ({ pool, decks }) => {
    const cards = sweepCardDb(pool)
    let recorded = 0
    decks().forEach((printed, i) => {
      const deck = engineDeck(printed)
      const rand = seededRandom(i + 1)
      let state = initGame(deck, deck, cards, { firstPlayer: 'player', rngSeed: i + 1, shuffle: cs => seededShuffle(cs, i + 1) })
      for (let step = 0; state.winner === null && step < 600; step++) {
        const moves = legalMoves(state).filter(m => m.type !== 'concede')
        const action = moves[Math.floor(rand() * moves.length)]
        const before = state
        const { state: after, effects } = resolveRecorded(before, action)
        expectJournalMatches(before, after, effects, `${printed.name} step ${step} ${JSON.stringify(action)}`)
        recorded += effects.length
        state = after
      }
    })
    expect(recorded).toBeGreaterThan(1000)
  }, 120_000)
})
