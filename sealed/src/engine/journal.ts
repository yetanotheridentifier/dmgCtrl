import type { DamageSource, GameState, PlayerId, UnitState } from './types'

/**
 * The effect journal: what the engine did while resolving an action, in order, each effect with the card
 * that caused it. `resolveRecorded` is how to read one; the game log is drawn from it.
 *
 * **It is a recorder beside the state, never a field on it.** The AI's search resolves thousands of
 * actions a decision and wants none of this, so a plain `resolve` records nothing and returns the same
 * state either way. Each helper that changes the board calls {@link note}, which does nothing unless a
 * recording is open.
 *
 * **Only what both players can see has a kind.** A draw, a card resourced or a card moved between a hand,
 * a deck and the resources is not recorded at all, so a reader of the journal has nothing to redact.
 *
 * `effectJournalGames.test.ts` replays the journal of random games over the board before each action and
 * holds the result to the board after, so a write to the board that does not call `note` fails there.
 */

/** A unit as it was when the effect reached it: by the time the journal is read it may have left play. */
export interface UnitRef {
  instanceId: string
  cardId: string
  controller: PlayerId
  /** The card it really is, for a unit in play as a copy (`UnitState.physicalCardId`). */
  physicalCardId?: string
}

/** What an effect landed on: a unit, or the base of the player named. */
export type Host = UnitRef | PlayerId

export type Change =
  | { kind: 'damage' | 'heal'; on: Host; amount: number }
  /** Upgrades and tokens attached together, or coming off together. */
  | { kind: 'gain' | 'lose'; on: Host; cardIds: string[] }
  /** A change of control. `unit` is as it was before, under its old controller. */
  | { kind: 'control'; unit: UnitRef; to: PlayerId }
  /** `moved`: it was an upgrade in play and is now a unit, which is not entering play. */
  | { kind: 'enter'; unit: UnitRef; moved?: true }
  /** `replaced`: its defeat was replaced, and where it goes is still to be settled (L3-37). */
  | { kind: 'leave'; unit: UnitRef; how: 'defeated' | 'returned' | 'captured' | 'attached' | 'replaced' }
  /** Cards reaching `owner`'s discard pile other than by leaving play. */
  | { kind: 'discard'; owner: PlayerId; cardIds: string[] }
  /** Cards shown out of a hand, which stay where they are. */
  | { kind: 'reveal'; player: PlayerId; cardIds: string[] }

export interface Effect {
  change: Change
  /** The card that caused it. Absent for what the rules do by themselves (a cost, an empty deck). */
  source?: DamageSource
}

let recording: Effect[] | undefined

/** Record an effect, caused by `source`: the ability resolving at the time unless the caller names one. */
export function note(state: GameState, change: Change, source: DamageSource | undefined = state.resolvingSource): void {
  recording?.push(source ? { change, source } : { change })
}

/** Run `run` with `to` as the open recording, putting back whatever was open before, even if it throws. */
function recordingTo<T>(to: Effect[] | undefined, run: () => T): T {
  const outer = recording
  recording = to
  try {
    return run()
  } finally {
    recording = outer
  }
}

/** Run `run` and return what it returned with the effects it applied. */
export function record<T>(run: () => T): { result: T; effects: Effect[] } {
  const effects: Effect[] = []
  return { result: recordingTo(effects, run), effects }
}

/** Run `run` without recording it, for a probe that resolves something only to look at what comes back. */
export const unrecorded = <T>(run: () => T): T => recordingTo(undefined, run)

export const unitRef = (unit: UnitState, controller: PlayerId): UnitRef =>
  ({ instanceId: unit.instanceId, cardId: unit.cardId, controller, ...(unit.physicalCardId ? { physicalCardId: unit.physicalCardId } : {}) })
