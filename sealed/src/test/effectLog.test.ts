import { describe, it, expect } from 'vitest'
import { effectLines, logEntries } from '../utils/effectLog'
import { describeAction, describeActionParts, partsText } from '../utils/describeAction'
import type { DescribePart } from '../utils/describeAction'
import { resolve, resolveRecorded } from '../engine/resolve'
import { record } from '../engine/journal'
import type { Change, Effect, UnitRef } from '../engine/journal'
import { drawCards, resourceTopOfDeck, returnResourceToHand } from '../engine/effects'
import { TOKEN_SHIELD } from '../engine/tokenUpgrades'
import '../engine/cardDefinitions' // side effect: registers card behaviours
import { state, player, unit, card, ready, CARDS } from './helpers/engineFixtures'
import { loadReport, replaySteps } from './helpers/replayReport'
import type { Action } from '../engine/actions'
import type { GameState, PendingChoice, PlayerId, PlayerState } from '../engine/types'

/**
 * The log's follow-up lines: what an action did, read off the effect journal. Every card below has a
 * name of its own, so a line that names one can be told from one that does not.
 */
const F = {
  ...CARDS,
  MINE: card({ id: 'MINE', name: 'My Trooper', type: 'unit', arena: 'ground', power: 2, hp: 5 }),
  THEIRS: card({ id: 'THEIRS', name: 'Their Trooper', type: 'unit', arena: 'ground', power: 3, hp: 5 }),
  EVENT: card({ id: 'EVENT', name: 'Some Event', type: 'event', cost: 1 }),
  UPG: card({ id: 'UPG', name: 'Some Upgrade', type: 'upgrade', cost: 1 }),
  ASH_258: card({ id: 'ASH_258', name: 'Grassroots Resistance', type: 'event', cost: 4 }),
  // Cards that only ever sit in a hidden zone in these tests.
  H_HAND: card({ id: 'H_HAND', name: 'Secret In Hand', type: 'unit', cost: 1 }),
  H_DECK: card({ id: 'H_DECK', name: 'Secret In Deck', type: 'unit', cost: 1 }),
  H_RES: card({ id: 'H_RES', name: 'Secret Resource', type: 'unit', cost: 1 }),
}
const SECRETS = ['H_HAND', 'H_DECK', 'H_RES']

type Sides = { player?: Partial<PlayerState>; opponent?: Partial<PlayerState> }
const board = (sides: Sides = {}, over: Partial<GameState> = {}): GameState =>
  state({ cards: F, players: { player: player(sides.player), opponent: player(sides.opponent) }, ...over })

const mine: UnitRef = { instanceId: 'u1', cardId: 'MINE', controller: 'player' }
const theirs: UnitRef = { instanceId: 'e1', cardId: 'THEIRS', controller: 'opponent' }
/** An effect, caused by `cardId` under `controller` when one is given. */
const fx = (change: Change, cardId?: string, controller: PlayerId = 'player'): Effect => (cardId ? { change, source: { cardId, controller } } : { change })

const parts = (effects: Effect[], named: DescribePart[] = []) => effectLines(board(), effects, named)
const lines = (effects: Effect[], named: DescribePart[] = []) => parts(effects, named).map(partsText)
const refs = (line: DescribePart[]) => line.flatMap(p => (typeof p === 'string' ? [] : [p]))

describe('effectLines: one line for each effect, in order', () => {
  it('says nothing when nothing happened', () => {
    expect(lines([])).toEqual([])
  })

  it.each<[string, Change, string]>([
    ['base damage', { kind: 'damage', on: 'opponent', amount: 4 }, "Opponent's base takes 4 damage"],
    ['base healing', { kind: 'heal', on: 'player', amount: 3 }, 'Your base heals 3'],
    ['unit damage', { kind: 'damage', on: theirs, amount: 2 }, 'Their Trooper takes 2 damage'],
    ['unit healing', { kind: 'heal', on: mine, amount: 2 }, 'My Trooper heals 2'],
    ['a token gained', { kind: 'gain', on: mine, cardIds: [TOKEN_SHIELD] }, 'My Trooper gains Shield'],
    ['several of a token gained together', { kind: 'gain', on: mine, cardIds: [TOKEN_SHIELD, TOKEN_SHIELD] }, 'My Trooper gains 2 Shield'],
    ['an upgrade lost', { kind: 'lose', on: mine, cardIds: ['UPG'] }, 'My Trooper loses Some Upgrade'],
    ['an upgrade on a base', { kind: 'gain', on: 'player', cardIds: ['UPG'] }, 'Your base gains Some Upgrade'],
    ['taking control', { kind: 'control', unit: theirs, to: 'player' }, 'You take control of Their Trooper'],
    ['the opponent taking control', { kind: 'control', unit: mine, to: 'opponent' }, 'Opponent takes control of My Trooper'],
    ['a unit entering play', { kind: 'enter', unit: theirs }, 'Their Trooper enters play'],
    ['an upgrade that becomes a unit', { kind: 'enter', unit: mine, moved: true }, 'My Trooper becomes a unit'],
    ['a defeat', { kind: 'leave', unit: theirs, how: 'defeated' }, 'Their Trooper is defeated'],
    ['a return to hand', { kind: 'leave', unit: theirs, how: 'returned' }, "Their Trooper returns to its owner's hand"],
    ['a capture', { kind: 'leave', unit: theirs, how: 'captured' }, 'Their Trooper is captured'],
    ['a unit that becomes an upgrade', { kind: 'leave', unit: mine, how: 'attached' }, 'My Trooper becomes an upgrade'],
    ['a discard', { kind: 'discard', owner: 'opponent', cardIds: ['THEIRS'] }, "Their Trooper goes to opponent's discard pile"],
    ['a reveal', { kind: 'reveal', player: 'opponent', cardIds: ['THEIRS', 'EVENT'] }, 'Opponent reveals Their Trooper, Some Event'],
  ])('%s', (_what, change, line) => {
    expect(lines([fx(change)])).toEqual([line])
  })

  it('links each card, coloured by who controls it', () => {
    expect(refs(parts([fx({ kind: 'damage', on: theirs, amount: 2 }, 'EVENT')])[0])).toEqual([
      { cardId: 'THEIRS', controller: 'opponent', text: 'Their Trooper' },
      { cardId: 'EVENT', controller: 'player', text: 'Some Event' },
    ])
  })

  it('keeps two effects on one unit apart, each with its own cause', () => {
    expect(lines([fx({ kind: 'damage', on: theirs, amount: 1 }, 'EVENT'), fx({ kind: 'damage', on: theirs, amount: 2 }, 'UPG')]))
      .toEqual(['Their Trooper takes 1 damage (Some Event)', 'Their Trooper takes 2 damage (Some Upgrade)'])
  })

  it('reports only the leaving of a unit that left play, with the cause of the damage that did it', () => {
    expect(lines([
      fx({ kind: 'gain', on: theirs, cardIds: [TOKEN_SHIELD] }),
      fx({ kind: 'damage', on: theirs, amount: 9 }, 'EVENT'),
      fx({ kind: 'leave', unit: theirs, how: 'defeated' }),
    ])).toEqual(['Their Trooper is defeated (Some Event)'])
  })

  it('reports what happens to a unit that left play and came back', () => {
    expect(lines([fx({ kind: 'leave', unit: mine, how: 'captured' }), fx({ kind: 'enter', unit: mine }), fx({ kind: 'damage', on: mine, amount: 1 })]))
      .toEqual(['My Trooper is captured', 'My Trooper enters play', 'My Trooper takes 1 damage'])
  })
})

describe('effectLines: naming the cause', () => {
  it('leaves out a cause the action line already links', () => {
    const named: DescribePart[] = ['Play ', { cardId: 'EVENT', controller: 'player', text: 'Some Event' }]
    expect(lines([fx({ kind: 'heal', on: 'player', amount: 2 }, 'EVENT')], named)).toEqual(['Your base heals 2'])
  })

  it('leaves out a cause that is the card the line is about', () => {
    expect(lines([fx({ kind: 'heal', on: mine, amount: 2 }, 'MINE')])).toEqual(['My Trooper heals 2'])
  })

  it('leaves out a cause that is no card, rather than print its id', () => {
    expect(lines([fx({ kind: 'heal', on: 'player', amount: 2 }, 'KEYWORD_RESTORE')])).toEqual(['Your base heals 2'])
  })
})

/**
 * One rule for what the action's own line already said. Numbers are always stated, because the
 * action line says what was chosen and these lines say what happened (a Shield may have taken the
 * damage). A card the action line links is not reported again for arriving where the play puts it.
 */
describe('effectLines: not repeating the action', () => {
  const named = (cardId: string, controller: PlayerId = 'player'): DescribePart[] => ['Play ', { cardId, controller, text: F[cardId as keyof typeof F].name }]

  it.each<[string, Change, string]>([
    ['the played unit entering play', { kind: 'enter', unit: mine }, 'MINE'],
    ['the played event reaching the discard pile', { kind: 'discard', owner: 'player', cardIds: ['EVENT'] }, 'EVENT'],
    ['the played upgrade being gained', { kind: 'gain', on: mine, cardIds: ['UPG'] }, 'UPG'],
    ['the card an answer reveals', { kind: 'reveal', player: 'player', cardIds: ['MINE'] }, 'MINE'],
  ])('does not report %s', (_what, change, played) => {
    expect(lines([fx(change)], named(played))).toEqual([])
  })

  it('still reports a second copy arriving: one naming accounts for one card', () => {
    expect(lines([fx({ kind: 'discard', owner: 'player', cardIds: ['EVENT', 'EVENT'] })], named('EVENT'))).toEqual(['Some Event goes to your discard pile'])
  })

  it('still reports what happened to a unit the action names', () => {
    expect(lines([fx({ kind: 'leave', unit: theirs, how: 'defeated' })], named('THEIRS', 'opponent'))).toEqual(['Their Trooper is defeated'])
  })
})

/** What the log holds after `action`, resolved by the engine. */
const logged = (s: GameState, by: PlayerId, action: Action) => logEntries(s, by, action, resolveRecorded(s, action).effects)

describe('logEntries: the action, then what it did', () => {
  /** Grassroots Resistance deals 3 and heals 3. Both are stated as outcomes, and both name the event. */
  it('Grassroots Resistance: the damage and the heal are both outcomes, and name the card', () => {
    const played = resolve(board({
      player: { resources: ready(10), hand: ['ASH_258'], base: { cardId: 'TST_B', damage: 7 } },
      opponent: { units: [unit('e', 'THEIRS')] },
    }), { type: 'playEvent', handIndex: 0 })
    const entries = logged(played, 'player', { type: 'acceptChoice', choiceId: played.pendingChoices![0].id, targetInstanceId: 'e' })
    expect(entries.map(e => e.text)).toEqual([
      'Deal 3 to Their Trooper, heal 3 from your base',
      'Their Trooper takes 3 damage (Grassroots Resistance)',
      'Your base heals 3 (Grassroots Resistance)',
    ])
    expect(entries.map(e => e.outcome ?? false)).toEqual([false, true, true])
    expect(entries.every(e => e.by === 'player')).toBe(true)
  })

  it('an attack says what it did to both units and to the base, without naming the attacker again', () => {
    const s = board({ player: { units: [unit('u1', 'MINE')] }, opponent: { units: [unit('e1', 'THEIRS')] } })
    const onUnit = logged(s, 'player', { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } }).map(e => e.text)
    expect(onUnit[0]).toBe('Attack Their Trooper with My Trooper')
    expect(onUnit.slice(1).sort()).toEqual(['My Trooper takes 3 damage', 'Their Trooper takes 2 damage'])
    expect(logged(s, 'player', { type: 'attack', attackerId: 'u1', target: { kind: 'base' } }).map(e => e.text)).toEqual([
      'Attack base with My Trooper',
      "Opponent's base takes 2 damage",
    ])
  })

  it('a played unit is one line: the play, with nothing repeated under it', () => {
    const s = board({ player: { resources: ready(5), hand: ['MINE'] } })
    expect(logged(s, 'player', { type: 'playUnit', handIndex: 0 }).map(e => e.text)).toEqual(['Play My Trooper (0)'])
  })

  it('keeps text and parts in step for every entry', () => {
    const s = board({ player: { units: [unit('u1', 'MINE')] }, opponent: { units: [unit('e1', 'THEIRS')] } })
    for (const e of logged(s, 'player', { type: 'attack', attackerId: 'u1', target: { kind: 'unit', instanceId: 'e1' } })) expect(partsText(e.parts)).toBe(e.text)
  })
})

/**
 * Cards made public by the answer to a choice are linked in the action line itself, since the choice
 * carries which card it was.
 */
describe('reveals and discards the action itself names are links', () => {
  const asked = (by: PlayerId, choice: PendingChoice, sides: Sides) => board(sides, { activePlayer: by, pendingChoices: [choice] })

  it('links a unit revealed from hand, for the opponent too', () => {
    const s = asked('opponent', { kind: 'revealUnitFromHand', id: 'c', controller: 'opponent', handIndices: [0], amount: 3 }, { opponent: { hand: ['THEIRS'] } })
    const action: Action = { type: 'acceptChoice', choiceId: 'c', handIndex: 0 }
    const parts = describeActionParts(s, 'opponent', action, { redact: true })
    expect(partsText(parts)).toBe('Reveal Their Trooper')
    expect(refs(parts)).toEqual([{ cardId: 'THEIRS', controller: 'opponent', text: 'Their Trooper' }])
  })

  it('links a card discarded from hand, and the discard is then not reported a second time', () => {
    const s = asked('opponent', { kind: 'selectDiscard', id: 'c', controller: 'opponent', count: 1 }, { opponent: { hand: ['H_HAND', 'THEIRS'] } })
    const action: Action = { type: 'acceptChoice', choiceId: 'c', handIndex: 1 }
    const parts = describeActionParts(s, 'opponent', action, { redact: true })
    expect(partsText(parts)).toBe('Discard Their Trooper')
    expect(refs(parts)).toEqual([{ cardId: 'THEIRS', controller: 'opponent', text: 'Their Trooper' }])
    expect(effectLines(s, resolveRecorded(s, action).effects, parts)).toEqual([])
  })

  it('joins back to the plain description for every linked answer', () => {
    const s = asked('player', { kind: 'revealUnitFromHand', id: 'c', controller: 'player', handIndices: [0], amount: 3 }, { player: { hand: ['MINE'] } })
    const action: Action = { type: 'acceptChoice', choiceId: 'c', handIndex: 0 }
    expect(partsText(describeActionParts(s, 'player', action))).toBe(describeAction(s, 'player', action))
  })
})

/**
 * Hidden information. Nothing the player could not see at the table may reach the log: the
 * opponent's hand, either deck, a card put down as a resource, or a card moved between two of those.
 * Each test moves a card through hidden zones only and checks that no line names it, in text or as a
 * link (a link would show the card on hover even under a line that reads "a card").
 */
describe('hidden information never reaches the log', () => {
  const namesSecret = (e: { text: string; parts: DescribePart[] }) =>
    SECRETS.some(id => e.text.includes(F[id as keyof typeof F].name) || e.text.includes(id) || refs(e.parts).some(r => r.cardId === id))

  const hiddenMoves: [string, Sides, (s: GameState) => GameState][] = [
    ['the opponent draws', { opponent: { deck: ['H_DECK', 'TST_U1'] } }, s => drawCards(s, 'opponent', 1)],
    ['the player draws', { player: { deck: ['H_DECK', 'TST_U1'] } }, s => drawCards(s, 'player', 1)],
    ['the opponent resources a card from hand', { opponent: { hand: ['H_HAND'] } }, s => resolve({ ...s, activePlayer: 'opponent', phase: 'regroup' }, { type: 'resourceCard', handIndex: 0 })],
    ['the opponent resources the top of their deck', { opponent: { deck: ['H_DECK'] } }, s => resourceTopOfDeck(s, 'opponent')],
    ['the opponent takes a resource back into hand', { opponent: { resources: [{ cardId: 'H_RES', exhausted: false }] } }, s => returnResourceToHand(s, 'opponent', 0)],
  ]

  it.each(hiddenMoves)('nothing is recorded when %s', (_what, from, move) => {
    const before = board(from)
    const { result, effects } = record(() => move(before))
    expect(result.players, 'the card did move').not.toEqual(before.players)
    expect(effects).toEqual([])
  })

  /** The opponent's own action line, which `redact` governs, for each answer that moves a hidden card. */
  const opponentAnswers: [string, PendingChoice, Partial<PlayerState>, Action][] = [
    ['resources a card from hand', { kind: 'mayResourceFromHand', id: 'c', controller: 'opponent' }, { hand: ['H_HAND'] }, { type: 'acceptChoice', choiceId: 'c', handIndex: 0 }],
    ['picks a card from hand for an effect', { kind: 'selectHandCardThen', id: 'c', controller: 'opponent', handIndices: [0], text: 'put a card from your hand on top of your deck', then: { cardId: 'X', owner: 'opponent' } }, { hand: ['H_HAND'] }, { type: 'acceptChoice', choiceId: 'c', handIndex: 0 }],
    ['searches for a card and resources it', { kind: 'searchDraw', id: 'c', controller: 'opponent', revealed: ['H_DECK', 'TST_U1'], eligibleIndices: [0, 1], resourceIt: true }, { deck: ['H_DECK', 'TST_U1'] }, { type: 'acceptChoice', choiceId: 'c', deckIndex: 0 }],
    ['searches for any card and draws it', { kind: 'searchDraw', id: 'c', controller: 'opponent', revealed: ['H_DECK', 'TST_U1'], eligibleIndices: [0, 1] }, { deck: ['H_DECK', 'TST_U1'] }, { type: 'acceptChoice', choiceId: 'c', deckIndex: 0 }],
  ]

  it.each(opponentAnswers)("the opponent's line names no card when it %s", (_what, choice, side, action) => {
    const s = board({ opponent: side }, { activePlayer: 'opponent', pendingChoices: [choice] })
    const parts = describeActionParts(s, 'opponent', action, { redact: true })
    expect(namesSecret({ text: partsText(parts), parts })).toBe(false)
    expect(partsText(parts)).toBe(describeAction(s, 'opponent', action, { redact: true }))
    // The same line unredacted does name it, so the check above can see a leak when there is one.
    const open = describeAction(s, 'opponent', action)
    expect(namesSecret({ text: open, parts: [open] }), open).toBe(true)
  })

  /**
   * A search that only some of the looked-at cards could satisfy is a search for a kind of card,
   * which every printing reveals ("reveal it, and draw it"). That one is public and stays named.
   */
  it('still names the card a filtered search reveals', () => {
    const choice: PendingChoice = { kind: 'searchDraw', id: 'c', controller: 'opponent', revealed: ['THEIRS', 'EVENT'], eligibleIndices: [0] }
    const s = board({ opponent: { deck: ['THEIRS', 'EVENT'] } }, { activePlayer: 'opponent', pendingChoices: [choice] })
    const parts = describeActionParts(s, 'opponent', { type: 'acceptChoice', choiceId: 'c', deckIndex: 0 }, { redact: true })
    expect(partsText(parts)).toBe('Draw Their Trooper')
    expect(refs(parts)).toEqual([{ cardId: 'THEIRS', controller: 'opponent', text: 'Their Trooper' }])
  })

  it('the player still sees their own picks named: only the opponent is redacted', () => {
    const choice: PendingChoice = { kind: 'mayResourceFromHand', id: 'c', controller: 'player' }
    const s = board({ player: { hand: ['MINE'] } }, { pendingChoices: [choice] })
    expect(describeAction(s, 'player', { type: 'acceptChoice', choiceId: 'c', handIndex: 0 })).toBe('Resource My Trooper')
  })

  /** Through the engine: the opponent's resource pick and regroup, start to finish. */
  it("resolving the opponent's resource pick logs that they resourced and nothing else", () => {
    const s = board({ opponent: { hand: ['H_HAND', 'THEIRS'] } }, { activePlayer: 'opponent', phase: 'regroup' })
    const action: Action = { type: 'resourceCard', handIndex: 0 }
    const entries = logged(s, 'opponent', action)
    expect(entries.map(e => e.text)).toEqual(['Resource a card'])
    expect(entries.some(namesSecret)).toBe(false)
  })

  /**
   * Every step of every filed report, which is real play against the real engine. A linked card must
   * be one the player could see: in play or in a discard pile either side of the action. And no line by the opponent may name a card of theirs that was in a
   * hidden zone both before and after, unless it is public somewhere too.
   */
  describe('over the filed reports', () => {
    const inPlay = (p: PlayerState) => [
      p.leader.cardId, p.base.cardId,
      ...(p.base.upgrades ?? []).map(u => u.cardId),
      ...(p.base.captured ?? []).map(c => c.cardId),
      ...p.units.flatMap(u => [u.cardId, u.physicalCardId ?? u.cardId, ...u.upgrades.map(x => x.cardId), ...(u.captured ?? []).map(c => c.cardId)]),
    ]
    const publicIds = (s: GameState) => new Set((['player', 'opponent'] as PlayerId[]).flatMap(id => [...inPlay(s.players[id]), ...s.players[id].discard]))
    const hiddenIds = (p: PlayerState) => new Set([...p.hand, ...p.deck, ...p.resources.map(r => r.cardId)])

    // The reports that replay from start to finish on the bundled card set with no inserted moves.
    const NAMES = ['grassrootsHeal', 'advantageToEnemy', 'debuffOnOwnUnit', 'deployedLeaderExhaust', 'sloaneSelfSentinel']

    it.each(NAMES)('%s: no outcome line links a card the player could not see', name => {
      const report = loadReport(name)
      const steps = replaySteps(report)
      let outcomes = 0
      report.moves.forEach((move, i) => {
        const before = steps[i], after = steps[i + 1]
        const seen = new Set([...publicIds(before), ...publicIds(after)])
        for (const entry of logged(before, move.by, move.action).filter(e => e.outcome)) {
          outcomes++
          for (const ref of refs(entry.parts)) expect(seen.has(ref.cardId), `move ${i}: "${entry.text}" links ${ref.cardId}`).toBe(true)
        }
      })
      expect(outcomes, 'a real game changes the board: zero lines would mean the walk measured nothing').toBeGreaterThan(5)
    })

    it.each(NAMES)("%s: no line of the opponent's names a card that stayed hidden", name => {
      const report = loadReport(name)
      const steps = replaySteps(report)
      let checked = 0, secrets = 0
      report.moves.forEach((move, i) => {
        if (move.by !== 'opponent') return
        const before = steps[i], after = steps[i + 1]
        const seen = new Set([...publicIds(before), ...publicIds(after)])
        const seenNames = new Set([...seen].map(id => before.cards[id]?.name))
        const stayedHidden = [...hiddenIds(before.players.opponent)].filter(id => hiddenIds(after.players.opponent).has(id) && !seen.has(id) && !seenNames.has(before.cards[id]?.name))
        for (const entry of logged(before, 'opponent', move.action)) {
          checked++
          secrets += stayedHidden.length
          for (const id of stayedHidden) {
            expect(refs(entry.parts).some(r => r.cardId === id), `move ${i}: "${entry.text}" links hidden ${id}`).toBe(false)
            expect(entry.text.includes(before.cards[id]?.name ?? id), `move ${i}: "${entry.text}" names hidden ${before.cards[id]?.name}`).toBe(false)
          }
        }
      })
      expect(checked).toBeGreaterThan(10)
      expect(secrets, 'cards that stayed hidden were actually compared against').toBeGreaterThan(100)
    })
  })
})
