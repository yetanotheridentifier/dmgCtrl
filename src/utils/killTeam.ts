// The Kill Team rules the game screen follows (core rules and Approved Ops 2026), as functions from
// one state to the next. The state is the whole game, so it is also what the log's undo restores.

export type Side = 'player' | 'opponent'
export type Op = 'crit' | 'tac' | 'kill'
export type ScoreKey = Op | 'cp'

export const OPS: Op[] = ['crit', 'tac', 'kill']
export const TURNING_POINTS = 4
const OP_MAX = 6
const STARTING_CP = 2

export interface KillTeamState {
  // 0 before the game.
  turningPoint: number
  initiative: Side | null
  player: Record<ScoreKey, number>
  opponent: Record<ScoreKey, number>
  // Picked in secret at the table, so entered only at the end.
  primary: Record<Side, Op | null>
  gameOver: boolean
}

const NO_SCORE: Record<ScoreKey, number> = { crit: 0, tac: 0, kill: 0, cp: STARTING_CP }

export const NEW_GAME: KillTeamState = {
  turningPoint: 0,
  initiative: null,
  player: NO_SCORE,
  opponent: NO_SCORE,
  primary: { player: null, opponent: null },
  gameOver: false,
}

// What each player gains as a turning point starts: 1, or 2 without initiative after the first.
export function cpGains(turningPoint: number, first: Side): Record<Side, number> {
  const second = turningPoint > 1 ? 2 : 1
  return first === 'player' ? { player: 1, opponent: second } : { player: second, opponent: 1 }
}

export function startTurningPoint(s: KillTeamState, first: Side): KillTeamState {
  if (s.turningPoint >= TURNING_POINTS) return s
  const turningPoint = s.turningPoint + 1
  const gains = cpGains(turningPoint, first)
  return {
    ...s,
    turningPoint,
    initiative: first,
    player: { ...s.player, cp: s.player.cp + gains.player },
    opponent: { ...s.opponent, cp: s.opponent.cp + gains.opponent },
  }
}

export const maxOf = (key: ScoreKey) => key === 'cp' ? Infinity : OP_MAX

export function changeScore(s: KillTeamState, side: Side, key: ScoreKey, by: number): KillTeamState {
  const value = Math.min(maxOf(key), Math.max(0, s[side][key] + by))
  return { ...s, [side]: { ...s[side], [key]: value } }
}

export const setPrimary = (s: KillTeamState, side: Side, op: Op): KillTeamState =>
  ({ ...s, primary: { ...s.primary, [side]: op } })

export const opsTotal = (s: KillTeamState, side: Side) => OPS.reduce((sum, op) => sum + s[side][op], 0)

export function primaryBonus(s: KillTeamState, side: Side): number {
  const op = s.primary[side]
  return op ? Math.ceil(s[side][op] / 2) : 0
}

export const finalTotal = (s: KillTeamState, side: Side) => opsTotal(s, side) + primaryBonus(s, side)

export function resultOf(s: KillTeamState): 'win' | 'loss' | 'draw' {
  const margin = finalTotal(s, 'player') - finalTotal(s, 'opponent')
  return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'draw'
}
