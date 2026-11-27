import ashSet from '../test/fixtures/ashSet.json'
import '../engine/cardDefinitions' // side effect: registers every implemented card ability
import type { SwuCard } from '../data/cards'
import { nextSeed } from '../engine/rng'
import { COMMIT_ID } from '../buildIdentity'
import type { Ai } from '../ai/types'
import { seating } from './seating'
import { runGames, newTally, addToTally, mergeTallies, reverseTally, type ScheduledGame, type Tally } from './gameRun'
import { buildMatchupDecks, type MatchupDeck } from './matchupDecks'
import { poolFor } from './setPools'
import { engineDeck, sweepCardDb } from './sweep'
import { writeFailures, FAILURES_DIR } from './reports'
import type { DropReason, GameResult } from './selfPlay'

/**
 * Deck-vs-deck matchup matrix (#392 follow-up): with one fixed AI model, play every deck against
 * every deck (mirrors included) and record the row deck's win rate and base-damage margin against the
 * column deck. First player is alternated so seat advantage cancels; that also means "i vs j" already
 * measures "j vs i", so only the upper triangle + diagonal is played and the rest is derived, halving
 * the work. That is a configuration of the one game runner (`gameRun.ts`), not a harness of its own:
 * one AI on both sides, the two sides being the row and column decks, and a triangle schedule.
 *
 * The result is N*N ordered cells, stored in SQLite so it can be interrogated: average a row for deck
 * strength under a fixed model, or diff two models' rows to see which decks improve or degrade.
 *
 * Every cell also carries the half of its games the row deck moved first in, so "A beats B 54%" can be
 * read as its two sub-rates. A cell hiding 68% on the play and 40% on the draw is the case that makes
 * the single number misleading rather than merely coarse.
 */

const POOL = ashSet as unknown as SwuCard[]

export interface MatchupCell {
  aLabel: string
  bLabel: string
  leaderA: string
  baseA: string
  leaderB: string
  baseB: string
  games: number
  winsA: number
  winRateA: number
  avgMargin: number
  /**
   * The on-play half: games deck A moved first in, and how many of those it won.
   *
   * **Only one half is stored.** The on-draw half is `games - gamesOnPlay` and `winsA - winsOnPlay`,
   * so the two sub-rates weight-average back to `winRateA` by construction rather than by agreement,
   * and no later change can leave them disagreeing with the number already trusted.
   */
  gamesOnPlay: number
  winsOnPlay: number
}

/** One dropped game: its cell, its seed, why it dropped, and once written, its replayable fixture. */
export interface MatrixFailure {
  aLabel: string
  bLabel: string
  seed: number
  reason: DropReason
  /** The thrown error's message, for a 'threw' drop. */
  error?: string
  /** The fixture's path in `bench-results/failures/`, set by {@link writeMatrixDrops}. */
  fixture?: string
}

export interface MatrixResult {
  commitId: string
  model: string
  deckCount: number
  /**
   * Which decks the games were played on, from {@link deckSuiteId}. Every suite has the same deck count
   * and the same labels, so without this a payload played on different decks passes for this run's.
   */
  deckSuite: string
  gamesPerCell: number
  seed: number
  dropped: number
  /**
   * Games this part actually completed.
   *
   * Not derivable from the cells: a pair off the diagonal produces two cells from **one** set of
   * games, since the reverse matchup is derived rather than replayed, so summing `cell.games` would
   * count most of them twice. A parent reporting progress needs the real figure.
   */
  gamesPlayed?: number
  /** N*N ordered pairs (row deck vs column deck). */
  cells: MatchupCell[]
  /** Every dropped game, in play order: `dropped` says how many, this says which and why. */
  failures: MatrixFailure[]
}

/** A matrix as played: the result, plus the dropped games whole, to be written out as fixtures. */
export interface MatrixRun extends MatrixResult {
  /** Parallel to `failures`. */
  droppedGames: GameResult[]
}

/** A cell from the row deck's tally. Its `games` are the completed ones. */
function cell(a: MatchupDeck, b: MatchupDeck, t: Tally): MatchupCell {
  const n = t.completed
  return {
    aLabel: a.label, bLabel: b.label,
    leaderA: a.leaderName, baseA: a.baseAspect,
    leaderB: b.leaderName, baseB: b.baseAspect,
    games: n, winsA: t.wins, winRateA: n === 0 ? 0 : t.wins / n, avgMargin: n === 0 ? 0 : t.marginSum / n,
    gamesOnPlay: t.gamesOnPlay, winsOnPlay: t.winsOnPlay,
  }
}

/**
 * Every unordered deck pair, or the subset belonging to one shard.
 *
 * **Dealt round-robin, never sliced.** The enumeration is `for i, for j >= i`, so a contiguous split
 * by `i` gives the first shard the 72 pairs of row 0 and the last shard a single pair: one shard would
 * run an order of magnitude longer than the rest and set the wall clock by itself.
 *
 * A child is told only its index and the count, so it deals itself its share. The alternative, the
 * parent handing over an explicit pair list, does not fit on a command line at 2,628 pairs, and it
 * would stop a shard being independently re-runnable, which is what resumption depends on.
 */
export function dealPairs(deckCount: number, shardIndex = 0, shardCount = 1): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let n = 0
  for (let i = 0; i < deckCount; i++) {
    for (let j = i; j < deckCount; j++) {
      if (n % shardCount === shardIndex) out.push([i, j])
      n++
    }
  }
  return out
}

/**
 * The seed a pair's games start from, derived from the pair rather than from iteration order.
 *
 * **This is what makes a sharded matrix comparable with a serial one.** The loop used to advance a
 * single shared seed as it went, so a pair's games depended on how many pairs had run before it: a
 * child playing every Nth pair would play different games, and no sharded result could ever be
 * checked against a serial one. Deriving from `(base, i, j)` removes the ordering dependency, so a
 * pair also becomes independently re-runnable for investigation.
 *
 * The multipliers are the usual odd 32-bit mixing constants, chosen only to spread neighbouring pairs
 * apart; `i` and `j` are mixed differently so `(3, 7)` and `(7, 3)` do not collide.
 */
export function pairSeed(base: number, i: number, j: number): number {
  const mixed = ((base ^ Math.imul(i + 1, 0x9E3779B1) ^ Math.imul(j + 1, 0x85EBCA77)) >>> 0) || 1
  return nextSeed(mixed)
}

/**
 * A short fingerprint of a deck set: every deck's label, leader, base and card counts.
 *
 * **The labels alone cannot tell two suites apart**, since they name only a leader and a base aspect.
 * A parent and its children each build the deck set, and when the children built a different seed
 * than the parent, four suites merged cleanly as one suite played four times. FNV-1a, because this only
 * has to separate the handful of suites a run directory could meet, not resist anyone.
 */
export function deckSuiteId(decks: MatchupDeck[]): string {
  const canonical = decks.map(d => {
    const cards = d.deck.cards.map(c => `${c.id}x${c.count}`).sort().join(',')
    return `${d.label}|${d.deck.leader}|${d.deck.base}|${cards}`
  }).join(';')
  let hash = 0x811c9dc5
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function runMatchupMatrix(
  decks: MatchupDeck[],
  ai: Ai,
  model: string,
  config: {
    gamesPerCell: number
    seed: number
    stepCeiling?: number
    /** Which share of the pairs to play. Defaults to all of them. */
    shardIndex?: number
    shardCount?: number
    /** Called with the running count of games played, so a 23-hour child is not silent for all of it.
     *  See `BenchConfig.onProgress`, which this mirrors. */
    onProgress?: (gamesPlayed: number) => void
    /** The set the decks were built from. ASH when absent. */
    pool?: SwuCard[]
  },
): MatrixRun {
  // Reprints are played under the id the engine implements them as, exactly as the sweep plays them.
  // ASH holds only canonical printings, so for ASH this is the plain card database.
  const cardDb = sweepCardDb(config.pool ?? POOL)
  const engineDecks = decks.map(d => engineDeck(d.deck))
  const pairs = dealPairs(decks.length, config.shardIndex ?? 0, config.shardCount ?? 1)

  // Side A is deck i and side B deck j, with one AI on both seats. Swapping which deck sits in the
  // player seat lands the seat advantage on neither deck, which is what makes the reverse-matchup
  // derivation below sound: it assumes the two directions are the same games, which an uncancelled
  // seat bias would falsify.
  function* schedule(): Generator<ScheduledGame<[number, number]>> {
    for (const pair of pairs) {
      const [i, j] = pair
      let seed = pairSeed(config.seed, i, j)
      for (let g = 0; g < config.gamesPerCell; g++) {
        seed = nextSeed(seed)
        yield { seed, seats: seating(g), deckA: engineDecks[i], deckB: engineDecks[j], key: pair }
      }
    }
  }

  const byPair = new Map<[number, number], Tally>(pairs.map(p => [p, newTally()]))
  const failures: MatrixFailure[] = []
  const droppedGames: GameResult[] = []
  runGames(schedule(), { aiA: ai, aiB: ai, cardDb, stepCeiling: config.stepCeiling, onProgress: config.onProgress },
    g => {
      addToTally(byPair.get(g.key)!, g)
      if (g.result.status !== 'dropped') return
      const [i, j] = g.key
      failures.push({
        aLabel: decks[i].label, bLabel: decks[j].label, seed: g.seed, reason: g.result.dropReason!,
        ...(g.result.dropError !== undefined ? { error: g.result.dropError } : {}),
      })
      droppedGames.push(g.result)
    })

  const cells: MatchupCell[] = []
  for (const [[i, j], t] of byPair) {
    cells.push(cell(decks[i], decks[j], t))
    // The same games give the reverse matchup, read from deck j's side.
    if (i !== j) cells.push(cell(decks[j], decks[i], reverseTally(t)))
  }
  const all = mergeTallies(byPair.values())

  return {
    commitId: COMMIT_ID,
    model,
    deckCount: decks.length,
    deckSuite: deckSuiteId(decks),
    gamesPerCell: config.gamesPerCell,
    seed: config.seed,
    dropped: all.dropped,
    gamesPlayed: all.games,
    cells,
    failures,
    droppedGames,
  }
}

/**
 * The drops grouped by cause: one line per reason and error message, most frequent first, so a run
 * that dropped games says at a glance whether it met one defect or several.
 */
export function dropSummary(failures: MatrixFailure[]): string[] {
  const counts = new Map<string, number>()
  for (const f of failures) {
    const key = f.error !== undefined ? `${f.reason}: ${f.error}` : f.reason
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, n]) => `${n}  ${key}`)
}

/**
 * Write each dropped game as a replayable fixture, with the sweep's own writer, and name the file on
 * its failure. Returns the payload without the games, which is what a child hands its parent and what
 * the store saves: the fixtures are on disk, and a payload carrying every move of every drop would
 * grow with the defect it reports.
 */
export function writeMatrixDrops(
  run: MatrixRun,
  runId: string,
  dir: string = FAILURES_DIR,
): { payload: MatrixResult; written: string[] } {
  const written = writeFailures(runId, run.droppedGames, dir)
  const { droppedGames, ...rest } = run
  void droppedGames
  return { payload: { ...rest, failures: run.failures.map((f, k) => ({ ...f, fixture: written[k] })) }, written }
}

/**
 * Banking and resuming a sharded matrix (#562).
 *
 * The head-to-head has banked each shard as it lands since #492; the matrix passed no banking callback
 * at all, so a run that died at hour 20 of 23 cost all 23 and told the operator to re-run the identical
 * command, which replayed every shard from zero. The children's payloads were on disk the whole time
 * and nothing read them back.
 *
 * **The matrix cannot resume the way the head-to-head does.** A head-to-head shard is a seed, so
 * re-running at a larger `--shard` extends the run, and the shard count is deliberately excluded from
 * its run key for that reason. A matrix child deals itself every Nth pair from `--shard-count N`, so
 * changing the count changes which pairs each child plays: `matrix-0.out` from a ten-shard run holds a
 * different set of pairs than shard 0 of an eight-shard run. The count is a resume condition here
 * rather than a free parameter.
 */

/**
 * The deck set a matrix plays, built the same way by the parent and by every child.
 *
 * `--seed` picks the deck suite as well as seeding the games, so one seed is one whole experiment, and
 * the run directory (which already keys on the seed) banks and resumes each suite separately. **Both
 * paths build their decks here** because each process builds its own: when the children built the
 * default seed instead, a four-suite run played one suite four times and every merge check passed. The
 * payload's `deckSuite` is what now refuses that, and `matrixChildArgs` is what hands the set on.
 */
export function matrixDecks(seed: number, set = 'ASH'): MatchupDeck[] {
  return buildMatchupDecks(poolFor([set]), 4, seed)
}

/**
 * The run directory's name. The set joins it only when it is not ASH, so every ASH run banked before
 * the matrix took a set keeps its directory and still resumes.
 */
export function matrixRunKey(model: string, gamesPerCell: number, seed: number, set: string): string {
  const base = `matrix__${model.replace(/[^A-Za-z0-9._-]/g, '_')}__g${gamesPerCell}__s${seed}`
  return set === 'ASH' ? base : `${base}__${set}`
}

/** A child's command line. `model` is absent when the parent was given none, so the child defaults
 *  the same way. */
export function matrixChildArgs(c: {
  gamesPerCell: number, seed: number, set: string, shardIndex: number, shardCount: number, out: string, model?: string,
}): string[] {
  return [
    'src/bench/main.ts', '--matrix', '--games', String(c.gamesPerCell), '--seed', String(c.seed), '--set', c.set,
    '--shard-index', String(c.shardIndex), '--shard-count', String(c.shardCount),
    '--out', c.out,
    ...(c.model !== undefined ? [c.model] : []),
  ]
}

/** One id per child, naming its log, its payload and its banked result, as `seed-N` does for the
 *  head-to-head. */
export const matrixShardIds = (shards: number): string[] =>
  Array.from({ length: shards }, (_, k) => `matrix-${k}`)

/**
 * May a payload already on disk stand in for running its shard again?
 *
 * The same four questions `pendingSeeds` asks, in the matrix's terms. **The commit stamp is the
 * load-bearing one**: nothing in the run directory's name changes when the code does, so without it a
 * re-run after an evaluation change would find every shard complete, replay the old cells in 0.0s and
 * present them as the new measurement.
 */
export function matrixPayloadUsable(
  payload: unknown,
  wanted: { commitId: string; model: string; gamesPerCell: number; seed: number; deckCount: number; deckSuite: string },
): boolean {
  if (typeof payload !== 'object' || payload === null) return false
  const p = payload as Partial<MatrixResult>
  if (!Array.isArray(p.cells) || p.cells.length === 0) return false
  return p.commitId === wanted.commitId
    && p.model === wanted.model
    && p.gamesPerCell === wanted.gamesPerCell
    && p.seed === wanted.seed
    && p.deckCount === wanted.deckCount
    && p.deckSuite === wanted.deckSuite
}

/** Which shards still need running, given the payloads that were readable and usable. */
export const pendingMatrixShards = (
  shards: number,
  banked: ReadonlyMap<string, MatrixResult>,
): string[] => matrixShardIds(shards).filter(id => !banked.has(id))

/**
 * Assemble the parts into one matrix, or refuse and say why.
 *
 * **This is the check the parent never made.** It merged whatever it was handed and trusted that N
 * shards' cells add up to the whole matrix. That held while every part came from one live spawn; once
 * parts can come back from disk it is exactly the assumption a wrong resume breaks, and a matrix with
 * quiet gaps is indistinguishable from a whole one while every row and leader average read off it is
 * wrong.
 */
export function mergeMatrixParts(
  parts: MatrixResult[],
  expectedCells: number,
): { ok: true; merged: MatrixResult } | { ok: false; reason: string } {
  if (parts.length === 0) return { ok: false, reason: 'no shard produced a result' }
  const cells = parts.flatMap(p => p.cells)
  const keys = new Set(cells.map(c => `${c.aLabel}|${c.bLabel}`))
  if (keys.size !== cells.length) {
    return { ok: false, reason: `${cells.length - keys.size} duplicate cell(s): two shards played the same pair` }
  }
  if (cells.length !== expectedCells) {
    return { ok: false, reason: `${cells.length} cells, expected ${expectedCells}` }
  }
  return {
    ok: true,
    merged: {
      ...parts[0],
      dropped: parts.reduce((n, p) => n + p.dropped, 0),
      gamesPlayed: parts.reduce((n, p) => n + (p.gamesPlayed ?? 0), 0),
      cells,
      failures: parts.flatMap(p => p.failures ?? []),
    },
  }
}

/**
 * Why this run may not continue into that directory, or null if it may.
 *
 * Refused rather than silently started fresh: the payloads already there belong to a different
 * partition of the same pairs, and merging them would produce duplicated cells and silent gaps.
 */
export function matrixResumeRefusal(banked: { shards: number } | null, requestedShards: number): string | null {
  if (banked === null || banked.shards === requestedShards) return null
  return `this run was started at --shard ${banked.shards} and you asked for ${requestedShards}. ` +
    'A matrix child deals itself every Nth pair, so the shard count decides which pairs it plays: ' +
    `re-run with --shard ${banked.shards} to resume, or delete the run directory to start again.`
}
