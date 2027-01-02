import { describe, it, expect } from 'vitest'
import { resolve, resolveRecorded } from '../engine/resolve'
import { note, record, unrecorded } from '../engine/journal'
import { dealDamageToBase, revealedFromHand } from '../engine/effects'
import { TOKEN_SHIELD } from '../engine/tokenUpgrades'
import '../engine/cardDefinitions' // side effect: registers card behaviours
import { state, player, unit, card, ready, CARDS } from './helpers/engineFixtures'
import { loadReport, replaySteps } from './helpers/replayReport'
import { expectJournalMatches } from './helpers/journalCheck'
import type { Action } from '../engine/actions'
import type { GameState, PlayerState } from '../engine/types'

const F = {
  ...CARDS,
  MINE: card({ id: 'MINE', name: 'My Trooper', type: 'unit', arena: 'ground', power: 2, hp: 5 }),
  THEIRS: card({ id: 'THEIRS', name: 'Their Trooper', type: 'unit', arena: 'ground', power: 3, hp: 5 }),
  ASH_258: card({ id: 'ASH_258', name: 'Grassroots Resistance', type: 'event', cost: 4 }),
}
const board = (sides: { player?: Partial<PlayerState>; opponent?: Partial<PlayerState> } = {}, over: Partial<GameState> = {}): GameState =>
  state({ cards: F, players: { player: player(sides.player), opponent: player(sides.opponent) }, ...over })

const attackUnit: Action = { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } }

describe('the effect journal', () => {
  /** The case the journal was asked for: a heal with no choice of its own, and the card that did it. */
  it('records each effect of an ability with the card that caused it', () => {
    const played = resolve(board({
      player: { resources: ready(10), hand: ['ASH_258'], base: { cardId: 'TST_B', damage: 7 } },
      opponent: { units: [unit('e1', 'THEIRS')] },
    }), { type: 'playEvent', handIndex: 0 })
    const { effects } = resolveRecorded(played, { type: 'acceptChoice', choiceId: played.pendingChoices![0].id, targetInstanceId: 'e1' })
    expect(effects.map(e => [e.change, e.source?.cardId])).toEqual([
      [{ kind: 'damage', on: { instanceId: 'e1', cardId: 'THEIRS', controller: 'opponent' }, amount: 3 }, 'ASH_258'],
      [{ kind: 'heal', on: 'player', amount: 3 }, 'ASH_258'],
    ])
  })

  it('names the unit that dealt each side of a combat', () => {
    const s = board({ player: { units: [unit('u1', 'MINE')] }, opponent: { units: [unit('e1', 'THEIRS')] } })
    const dealt = resolveRecorded(s, attackUnit).effects.filter(e => e.change.kind === 'damage')
    expect(dealt.map(e => e.source?.cardId).sort()).toEqual(['MINE', 'THEIRS'])
  })

  it('records a Shield spent and no damage, which the board alone cannot tell from a Shield defeated', () => {
    const s = board({ player: { units: [unit('u1', 'MINE')] }, opponent: { units: [unit('e1', 'THEIRS', { upgrades: [{ cardId: TOKEN_SHIELD, owner: 'opponent' }] })] } })
    const onDefender = resolveRecorded(s, attackUnit).effects.map(e => e.change).filter(c => 'on' in c && typeof c.on !== 'string' && c.on.instanceId === 'e1')
    expect(onDefender.map(c => c.kind)).toEqual(['lose'])
  })

  it('records a reveal, which leaves no trace on the board', () => {
    const s = board({ opponent: { hand: ['THEIRS'] } })
    const { result, effects } = record(() => revealedFromHand(s, 'opponent', ['THEIRS']))
    expect(result).toBe(s)
    expect(effects.map(e => e.change)).toEqual([{ kind: 'reveal', player: 'opponent', cardIds: ['THEIRS'] }])
  })

  /** The search resolves thousands of actions a decision, so the journal must leave nothing on a state. */
  it('resolves to exactly the state an unrecorded resolve does', () => {
    const s = board({ player: { units: [unit('u1', 'MINE')] }, opponent: { units: [unit('e1', 'THEIRS')] } })
    expect(resolveRecorded(s, attackUnit).state).toEqual(resolve(s, attackUnit))
  })

  it('keeps nothing outside a recording, nor from a run whose result is thrown away', () => {
    const s = board()
    note(s, { kind: 'damage', on: 'player', amount: 9 })
    const { effects } = record(() => {
      unrecorded(() => dealDamageToBase(s, 'player', 5))
      return dealDamageToBase(s, 'player', 1)
    })
    expect(effects.map(e => e.change)).toEqual([{ kind: 'damage', on: 'player', amount: 1 }])
  })

  it('stops recording when the action throws', () => {
    expect(() => record(() => { throw new Error('bad action') })).toThrow('bad action')
    expect(record(() => 0).effects).toEqual([])
  })
})

/** Real games, start to finish: every change to the board is in the journal, and nothing else is. */
describe('the journal accounts for every change to the board', () => {
  const NAMES = ['grassrootsHeal', 'advantageToEnemy', 'debuffOnOwnUnit', 'deployedLeaderExhaust', 'sloaneSelfSentinel']

  it.each(NAMES)('%s', name => {
    const report = loadReport(name)
    const steps = replaySteps(report)
    let recorded = 0
    report.moves.forEach((move, i) => {
      const { state: after, effects } = resolveRecorded(steps[i], move.action)
      expectJournalMatches(steps[i], after, effects, `move ${i}`)
      recorded += effects.length
    })
    expect(recorded, 'a real game changes the board').toBeGreaterThan(5)
  })
})
