import { expect } from 'vitest'
import type { Effect, UnitRef } from '../../engine/journal'
import type { GameState, PlayerId, UnitState } from '../../engine/types'

/**
 * Hold a journal to the board: applying the effects recorded for an action to the board before it must
 * give the board after it. A change the engine makes without recording it, or records without making,
 * fails here whichever card caused it, so a new write site cannot be missed quietly.
 *
 * It tracks what the journal covers: each unit's controller, damage and upgrades, each base's damage and
 * upgrades, and every card that arrived in a discard pile.
 */
const SIDES: PlayerId[] = ['player', 'opponent']

interface Body { controller: PlayerId; damage: number; upgrades: string[] }

const unitBody = (unit: UnitState, controller: PlayerId): Body => ({ controller, damage: unit.damage, upgrades: unit.upgrades.map(u => u.cardId) })

function bodies(state: GameState): Map<string, Body> {
  const all = new Map<string, Body>()
  for (const side of SIDES) {
    for (const unit of state.players[side].units) all.set(unit.instanceId, unitBody(unit, side))
    const { damage, upgrades } = state.players[side].base
    all.set(`base-${side}`, { controller: side, damage, upgrades: (upgrades ?? []).map(u => u.cardId) })
  }
  return all
}

const sorted = (all: Map<string, Body>) => [...all].map(([id, b]) => ({ id, ...b, upgrades: [...b.upgrades].sort() })).sort((a, b) => a.id.localeCompare(b.id))

const keyOf = (host: UnitRef | PlayerId): string => (typeof host === 'string' ? `base-${host}` : host.instanceId)

export function expectJournalMatches(before: GameState, after: GameState, effects: readonly Effect[], where = ''): void {
  const board = bodies(before)
  /** Cards the journal says could have reached a discard pile. */
  const accounted: string[] = []
  const at = (host: UnitRef | PlayerId): Body => {
    const body = board.get(keyOf(host))
    if (!body) throw new Error(`${where}: an effect on ${keyOf(host)}, which is not in play: ${JSON.stringify(effects)}`)
    return body
  }
  for (const { change: c } of effects) {
    switch (c.kind) {
      case 'damage': at(c.on).damage += c.amount; break
      case 'heal': at(c.on).damage -= c.amount; break
      case 'gain': at(c.on).upgrades.push(...c.cardIds); break
      case 'lose':
        for (const id of c.cardIds) {
          const held = at(c.on).upgrades
          expect(held, `${where}: loses ${id}`).toContain(id)
          held.splice(held.indexOf(id), 1)
          accounted.push(id)
        }
        break
      case 'control': at(c.unit).controller = c.to; break
      case 'enter': board.set(c.unit.instanceId, { controller: c.unit.controller, damage: 0, upgrades: [] }); break
      case 'leave': {
        accounted.push(c.unit.physicalCardId ?? c.unit.cardId, ...at(c.unit).upgrades)
        board.delete(c.unit.instanceId)
        break
      }
      case 'discard': accounted.push(...c.cardIds); break
      case 'reveal': break
    }
  }
  expect(sorted(board), where).toEqual(sorted(bodies(after)))

  for (const side of SIDES) {
    const had = [...before.players[side].discard]
    for (const id of after.players[side].discard) {
      if (had.includes(id)) had.splice(had.indexOf(id), 1)
      else {
        expect(accounted, `${where}: ${id} reached ${side}'s discard pile`).toContain(id)
        accounted.splice(accounted.indexOf(id), 1)
      }
    }
  }
}
