import ashSet from '../fixtures/ashSet.json'
import baylanExhaust from '../fixtures/reports/baylanExhaust.json'
import cassianBaseAttackerAttacked from '../fixtures/reports/cassianBaseAttackerAttacked.json'
import exhaustedLeaderDraw from '../fixtures/reports/exhaustedLeaderDraw.json'
import haulcraftPrompt from '../fixtures/reports/haulcraftPrompt.json'
import hondoDeckTopGreedy from '../fixtures/reports/hondoDeckTopGreedy.json'
import hondoTopCard from '../fixtures/reports/hondoTopCard.json'
import lawSet from '../fixtures/lawSet.json'
import attackBuffPersists from '../fixtures/reports/attackBuffPersists.json'
import advantageToEnemy from '../fixtures/reports/advantageToEnemy.json'
import debuffOnOwnUnit from '../fixtures/reports/debuffOnOwnUnit.json'
import deployedLeaderExhaust from '../fixtures/reports/deployedLeaderExhaust.json'
import grassrootsHeal from '../fixtures/reports/grassrootsHeal.json'
import kimogilaArena from '../fixtures/reports/kimogilaArena.json'
import maeShieldAmbush from '../fixtures/reports/maeShieldAmbush.json'
import triggerOrderNotOffered from '../fixtures/reports/triggerOrderNotOffered.json'
import minefieldArenaChoice from '../fixtures/reports/minefieldArenaChoice.json'
import nestedDeployShieldTarget from '../fixtures/reports/nestedDeployShieldTarget.json'
import palpatinesReturnTwoPlays from '../fixtures/reports/palpatinesReturnTwoPlays.json'
import plotSpendsBeforePlayUnit from '../fixtures/reports/plotSpendsBeforePlayUnit.json'
import plotChainStaleCandidate from '../fixtures/reports/plotChainStaleCandidate.json'
import papanoidaDiscloseReoffer from '../fixtures/reports/papanoidaDiscloseReoffer.json'
import secSet from '../fixtures/secSet.json'
import grievousKelnaccaPay from '../fixtures/reports/grievousKelnaccaPay.json'
import hmwSet from '../fixtures/hmwSet.json'
import rampResourceReady from '../fixtures/reports/rampResourceReady.json'
import shieldedSentinelLockout from '../fixtures/reports/shieldedSentinelLockout.json'
import sabineNothingToPlay from '../fixtures/reports/sabineNothingToPlay.json'
import sabineThenUnit from '../fixtures/reports/sabineThenUnit.json'
import sloaneSelfSentinel from '../fixtures/reports/sloaneSelfSentinel.json'
import shieldedSentinelPing from '../fixtures/reports/shieldedSentinelPing.json'
import triggerProbeOverflow from '../fixtures/reports/triggerProbeOverflow.json'
import vaneFriendlyUpgrade from '../fixtures/reports/vaneFriendlyUpgrade.json'
import vaneFriendlyUpgradeCards from '../fixtures/reports/vaneFriendlyUpgradeCards.json'
import warriorAmbushDecline from '../fixtures/reports/warriorAmbushDecline.json'
import { buildCardDb } from '../../engine/cardDb'
import { sweepPool } from '../../bench/setPools'
import { resolve } from '../../engine/resolve'
import '../../engine/cardDefinitions' // side-effect: registers every implemented card
import { cardId as cardIdOf, type SwuCard } from '../../data/cards'
import { replayStates, withCardDb, type ReplayData, type ReplayInserts } from '../../engine/replay'
import type { GameState, PlayerId } from '../../engine/types'
import type { Action } from '../../engine/actions'

/**
 * Replaying a filed bug report (#373).
 *
 * A report carries `initialState` plus every move, which re-resolve to the exact same game because
 * the AI draws from `state.rngSeed` (#366). That makes a ticket a runnable fixture: drop its JSON
 * in `fixtures/reports/`, replay it here, and inspect any point in the game. Both #365 and the
 * Grogu initiative hang showed the visible symptom appearing several moves after the actual
 * divergence, which is exactly what stepping through a replay finds and a screenshot cannot.
 */

/**
 * The shape of the `<details>` payload in a report, which is replay data like any other: the
 * hydrating and the stepping are the engine's (`engine/replay.ts`), shared with everything else
 * that replays a recorded game.
 */
export type Report = ReplayData

const ashCards = ashSet as SwuCard[]

/**
 * Filed reports, keyed by name. Imported rather than read from disk so they are typechecked and
 * bundled the same way the other fixtures are; add an entry when a new report is worth keeping.
 */
const REPORTS: Record<string, unknown> = {
  advantageToEnemy, attackBuffPersists, baylanExhaust, cassianBaseAttackerAttacked, debuffOnOwnUnit, deployedLeaderExhaust,
  exhaustedLeaderDraw, grassrootsHeal, grievousKelnaccaPay, haulcraftPrompt, hondoDeckTopGreedy, hondoTopCard, kimogilaArena, maeShieldAmbush, minefieldArenaChoice,
  nestedDeployShieldTarget, palpatinesReturnTwoPlays, papanoidaDiscloseReoffer, plotChainStaleCandidate, plotSpendsBeforePlayUnit, rampResourceReady,
  sabineNothingToPlay, sabineThenUnit, shieldedSentinelLockout, shieldedSentinelPing, sloaneSelfSentinel, triggerOrderNotOffered,
  triggerProbeOverflow, vaneFriendlyUpgrade, warriorAmbushDecline,
}

/**
 * Card data a report needs from outside ASH, since the bundled fixture is ASH only. Keyed by the
 * report it belongs to, so `loadReport` callers can pass it straight through as `extra`.
 */
export const REPORT_CARDS: Record<string, SwuCard[]> = {
  vaneFriendlyUpgrade: vaneFriendlyUpgradeCards as SwuCard[],
  hondoDeckTopGreedy: lawSet as unknown as SwuCard[],
  // Bench fixtures from one set's games, under the ids those games played (reprints as implemented).
  plotChainStaleCandidate: sweepPool(secSet as unknown as SwuCard[]),
  papanoidaDiscloseReoffer: sweepPool(secSet as unknown as SwuCard[]),
  grievousKelnaccaPay: sweepPool(hmwSet as unknown as SwuCard[]),
}

/**
 * Rebuild the card database the report omitted. `extra` supplies cards from outside ASH: reports
 * from mixed-set pools reference them, and the bundled fixture only covers ASH.
 *
 * Throws naming the missing ids rather than failing later in an unrelated place.
 */
export function hydrate(report: Report, extra: SwuCard[] = []): GameState {
  return withCardDb(
    report,
    buildCardDb([...ashCards, ...extra]),
    'The bundled fixture is ASH only; pass the other sets\' cards as `extra`.',
  )
}

/** Actions to apply just before a report's move `i`, as a function of the live board (see `replayWith`). */
export type { ReplayInserts }

/**
 * Every state in order: index 0 is the starting position, index n is the state after move n-1. Use
 * this to step through and find where the game first goes wrong. With `inserts`, each inserted action
 * adds its own state too, so the indices no longer line up with move numbers.
 */
export function replaySteps(report: Report, extra: SwuCard[] = [], inserts: ReplayInserts = {}): GameState[] {
  return replayStates(hydrate(report, extra), report.moves, inserts)
}

/**
 * A report as it would have been recorded with the paying step in front of every cost.
 *
 * A game recorded while only a card played from hand asked what else pays has no answer in it for
 * the step a player holding a Credit token (or a paying unit) now meets on a leader's action, an
 * ability's cost or a play out of another zone. Those costs were paid with resources alone, so the
 * answer the reporter would have given is Done with nothing picked: it is added as a move of its own
 * wherever a step is waiting and the next recorded move does not answer it. Move indices after the
 * first added move are shifted by the number added before them.
 */
export function withPayingStepsAnswered(report: Report, extra: SwuCard[] = []): Report {
  let s = hydrate(report, extra)
  const moves: Report['moves'] = []
  for (const move of report.moves) {
    const step = s.pendingChoices?.find(c => c.kind === 'payWith')
    if (step && !('choiceId' in move.action && move.action.choiceId === step.id)) {
      const done: Action = { type: 'skipTrigger', choiceId: step.id }
      moves.push({ by: step.controller, action: done })
      s = resolve(s, done)
    }
    moves.push(move)
    s = resolve(s, move.action)
  }
  return { ...report, moves }
}

/** The state a report ends in, which is the board the reporter was looking at. */
export function replay(report: Report, extra: SwuCard[] = []): GameState {
  const states = replaySteps(report, extra)
  return states[states.length - 1]
}

/**
 * The state after the first `moveCount` moves.
 *
 * A report's move list was recorded against the BUGGY behaviour, so a fix that raises a choice the
 * reporter never saw makes the tail unreplayable: their next move answers a position that no longer
 * exists. Stop at the move the report is actually about and assert there. Diverging afterwards is
 * the fix working, not the fixture rotting.
 */
export function replayUpTo(report: Report, moveCount: number, extra: SwuCard[] = []): GameState {
  return replay({ ...report, moves: report.moves.slice(0, moveCount) }, extra)
}

/**
 * Replay a report, injecting extra actions along the way: `inserts[i]` is applied to the board just
 * before the report's move `i`.
 *
 * The other way to keep a report usable once a fix raises a choice the reporter never saw. Where
 * `replayUpTo` stops short of the change, this plays past it by answering the new question the way
 * they would have, which is what a report whose interesting moment is well after the new prompt needs.
 * Each insert is a function of the live board, since a new choice's id is generated, not recorded.
 */
export function replayWith(
  report: Report,
  inserts: ReplayInserts,
  moveCount = report.moves.length,
  extra: SwuCard[] = [],
): GameState {
  const states = replaySteps({ ...report, moves: report.moves.slice(0, moveCount) }, extra, inserts)
  return states[states.length - 1]
}

/**
 * An insert for a report recorded while a turn-order defect gave one player two actions in a row: a
 * resume marker left behind after its choices drained, or none recorded when a choice was handed
 * over. The engine now passes the turn there, so the other player's missing turn is filled with a
 * pass, which leaves the board as the reporter saw it.
 */
export const missingTurn = (): Action[] => [{ type: 'pass' }]

/** Answer an outstanding "which of my abilities resolves next" by naming the card it belongs to. */
export function pickTrigger(state: GameState, cardId: string): Action[] {
  const ask = (state.pendingChoices ?? []).find(c => c.kind === 'chooseNextTrigger')
  if (!ask || ask.kind !== 'chooseNextTrigger') return []
  const optionIndex = ask.candidates.findIndex(c => c.cardId === cardId)
  if (optionIndex === -1) throw new Error(`pickTrigger: no ${cardId} among ${ask.candidates.map(c => c.cardId).join(', ')}`)
  return [{ type: 'acceptChoice', choiceId: ask.id, optionIndex }]
}

/** A report filed under `fixtures/reports/`, by name. */
export function loadReport(name: keyof typeof REPORTS | string): Report {
  const report = REPORTS[name]
  if (!report) throw new Error(`replayReport: no fixture named "${name}" (have: ${Object.keys(REPORTS).join(', ')})`)
  return report as Report
}

/**
 * Replay a report with an INERT copy of `cardId` in its place: same printed card, a new id nothing has
 * registered. For a report recorded while that card did nothing, which registering it later broke: a
 * leader whose When Deployed now raises a choice the reporter never saw, long before the move the
 * report is about. Where the new behaviour is beside the point, this keeps the game as it was played.
 * Returns the rewritten report and the card data to pass as `extra` (which already includes `pool`).
 */
export function withInertCard(report: Report, cardId: string, pool: SwuCard[]): { report: Report; extra: SwuCard[] } {
  const row = pool.find(c => cardIdOf(c.Set, c.Number) === cardId)
  if (!row) throw new Error(`withInertCard: ${cardId} is not in the pool`)
  const standInNumber = `${row.Number}-inert`
  const standIn = cardIdOf(row.Set, standInNumber)
  const swap = (id: string) => (id === cardId ? standIn : id)
  const side = (p: Report['initialState']['players'][PlayerId]) => ({
    ...p,
    leader: { ...p.leader, cardId: swap(p.leader.cardId) },
    hand: p.hand.map(swap),
    deck: p.deck.map(swap),
    discard: p.discard.map(swap),
    units: p.units.map(u => ({ ...u, cardId: swap(u.cardId) })),
  })
  const { players } = report.initialState
  return {
    report: { ...report, initialState: { ...report.initialState, players: { player: side(players.player), opponent: side(players.opponent) } } },
    extra: [...pool, { ...row, Number: standInNumber }],
  }
}
