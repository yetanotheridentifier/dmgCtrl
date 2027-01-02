// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { NEW_GAME, changeScore, finalTotal, opsTotal, primaryBonus, resultOf, setPrimary, startTurningPoint, type KillTeamState } from '../utils/killTeam'

const scored = (player: Partial<KillTeamState['player']>, opponent: Partial<KillTeamState['opponent']> = {}): KillTeamState => ({
  ...NEW_GAME,
  player: { ...NEW_GAME.player, ...player },
  opponent: { ...NEW_GAME.opponent, ...opponent },
})

describe('Kill Team: Command Points', () => {
  it('each player starts with 2', () => {
    expect([NEW_GAME.player.cp, NEW_GAME.opponent.cp]).toEqual([2, 2])
  })

  it('each player gains 1 in turning point 1, whoever has initiative', () => {
    for (const first of ['player', 'opponent'] as const) {
      const s = startTurningPoint(NEW_GAME, first)
      expect(s).toMatchObject({ turningPoint: 1, initiative: first })
      expect([s.player.cp, s.opponent.cp]).toEqual([3, 3])
    }
  })

  it('from turning point 2 the player without initiative gains 2', () => {
    const one = startTurningPoint(NEW_GAME, 'player')
    const mine = startTurningPoint(one, 'player')
    expect([mine.turningPoint, mine.player.cp, mine.opponent.cp]).toEqual([2, 4, 5])
    const theirs = startTurningPoint(one, 'opponent')
    expect([theirs.player.cp, theirs.opponent.cp]).toEqual([5, 4])
  })

  it('unspent points carry over, and spending stops at 0', () => {
    let s = startTurningPoint(NEW_GAME, 'player')
    s = changeScore(s, 'player', 'cp', -1)
    expect(startTurningPoint(s, 'player').player.cp).toBe(3)
    for (let i = 0; i < 5; i++) s = changeScore(s, 'player', 'cp', -1)
    expect(s.player.cp).toBe(0)
  })

  it('has no upper limit', () => {
    expect(changeScore(scored({ cp: 12 }), 'player', 'cp', 1).player.cp).toBe(13)
  })

  it('there is no turning point after the fourth', () => {
    let s = NEW_GAME
    for (let i = 0; i < 4; i++) s = startTurningPoint(s, 'player')
    expect(startTurningPoint(s, 'player')).toBe(s)
  })
})

describe('Kill Team: Victory Points', () => {
  it.each(['crit', 'tac', 'kill'] as const)('%s runs from 0 to 6, for one player at a time', op => {
    expect(changeScore(scored({ [op]: 6 }), 'player', op, 1).player[op]).toBe(6)
    expect(changeScore(NEW_GAME, 'player', op, -1).player[op]).toBe(0)
    const s = changeScore(NEW_GAME, 'opponent', op, 1)
    expect([s.player[op], s.opponent[op]]).toEqual([0, 1])
  })

  it('the total of the ops leaves out Command Points', () => {
    expect(opsTotal(scored({ crit: 3, tac: 2, kill: 1, cp: 9 }), 'player')).toBe(6)
  })

  it.each([[0, 0], [1, 1], [2, 1], [3, 2], [5, 3], [6, 3]])('a primary op scoring %i adds %i: half, rounded up', (score, bonus) => {
    expect(primaryBonus(setPrimary(scored({ tac: score }), 'player', 'tac'), 'player')).toBe(bonus)
  })

  it('no primary op chosen adds nothing', () => {
    expect(primaryBonus(scored({ crit: 6 }), 'player')).toBe(0)
  })

  it('tops out at 21', () => {
    expect(finalTotal(setPrimary(scored({ crit: 6, tac: 6, kill: 6 }), 'player', 'kill'), 'player')).toBe(21)
  })
})

describe('Kill Team: the result', () => {
  it('most Victory Points wins, primary ops included', () => {
    const level = scored({ crit: 4, tac: 2 }, { crit: 3, tac: 3 })
    expect(resultOf(level)).toBe('draw')
    const picked = setPrimary(setPrimary(level, 'player', 'tac'), 'opponent', 'crit')
    expect(resultOf(picked)).toBe('loss')
    expect(resultOf(setPrimary(level, 'player', 'crit'))).toBe('win')
  })
})
