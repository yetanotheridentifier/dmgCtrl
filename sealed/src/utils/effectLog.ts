import type { Action } from '../engine/actions'
import type { Effect, Host, UnitRef } from '../engine/journal'
import type { DamageSource, GameState, PlayerId } from '../engine/types'
import { cardOfAbilityId } from '../engine/types'
import { describeActionParts, partsText } from './describeAction'
import type { DescribePart } from './describeAction'
import type { LogEntry } from '../hooks/useGame'

/**
 * The game log's entries for an action: what was chosen, then what the engine did about it, read from
 * the effect journal (`engine/journal.ts`). The journal holds only what both players can see, so nothing
 * here decides what to hide.
 */

type CardRef = Exclude<DescribePart, string>

/** Remove one `id` from `ids`, saying whether there was one to remove. */
function takeOne(ids: string[], id: string): boolean {
  const at = ids.indexOf(id)
  if (at !== -1) ids.splice(at, 1)
  return at !== -1
}

/** `ids` as one entry per distinct id with how many there were, in first-seen order. */
function counted(ids: readonly string[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  return [...counts]
}

const LEFT = { defeated: ' is defeated', returned: " returns to its owner's hand", captured: ' is captured', attached: ' becomes an upgrade', replaced: ' leaves play' }

/**
 * One line per effect, in the order they happened, each ending with the card that caused it.
 *
 * `named` is the action's own line, which says what was chosen where these say what happened, so numbers
 * are always stated (a Shield may have taken the damage). What that line already links is not repeated:
 * - **as the cause**: an attack's damage does not name the attacker again;
 * - **as a card arriving** where the play puts it: the unit played entering play, the event played
 *   reaching the discard pile, the upgrade played being gained, a card the answer says is revealed or
 *   discarded. One link accounts for one card.
 *
 * What an action did to a unit that then left play is left out, since the leaving is the line. A defeat
 * with no cause of its own takes the cause of the damage that led to it.
 */
export function effectLines(state: GameState, effects: readonly Effect[], named: readonly DescribePart[] = []): DescribePart[][] {
  const linked = named.flatMap(p => (typeof p === 'string' ? [] : [p.cardId]))
  const spoken = [...linked]
  const ref = (cardId: string, controller: PlayerId): CardRef => ({ cardId, controller, text: state.cards[cardId]?.name ?? cardId })
  const unit = (u: UnitRef): CardRef => ref(u.cardId, u.controller)
  const host = (on: Host): DescribePart => (typeof on !== 'string' ? unit(on) : on === 'player' ? 'Your base' : "Opponent's base")
  /** The cause, unless the line or the action has already named it, or it is no card (a keyword's own ability). */
  const from = (source: DamageSource | undefined, subject?: string): DescribePart[] => {
    const cardId = source && cardOfAbilityId(source.cardId)
    if (!cardId || !state.cards[cardId] || cardId === subject || linked.includes(cardId)) return []
    return [' (', ref(cardId, source.controller), ')']
  }

  /** Where each unit last left play, and what last damaged it before. */
  const leftAt = new Map<string, number>()
  effects.forEach(({ change }, i) => { if (change.kind === 'leave') leftAt.set(change.unit.instanceId, i) })
  const damagedBy = new Map<string, DamageSource | undefined>()

  return effects.flatMap(({ change: c, source }, i): DescribePart[][] => {
    if ('on' in c && typeof c.on !== 'string') {
      if (c.kind === 'damage') damagedBy.set(c.on.instanceId, source)
      if ((leftAt.get(c.on.instanceId) ?? -1) > i) return []
    }
    switch (c.kind) {
      case 'damage':
      case 'heal': {
        const subject = typeof c.on === 'string' ? undefined : c.on.cardId
        return [[host(c.on), c.kind === 'damage' ? ` takes ${c.amount} damage` : ` heals ${c.amount}`, ...from(source, subject)]]
      }
      case 'gain':
      case 'lose': {
        const on = c.on
        const cards = c.kind === 'gain' ? c.cardIds.filter(id => !takeOne(spoken, id)) : c.cardIds
        const side = typeof on === 'string' ? on : on.controller
        return counted(cards).map(([id, n]) => [host(on), ` ${c.kind}s `, ...(n > 1 ? [`${n} `] : []), ref(id, side), ...from(source, typeof on === 'string' ? id : on.cardId)])
      }
      case 'control':
        return [[c.to === 'player' ? 'You take control of ' : 'Opponent takes control of ', ref(c.unit.cardId, c.to), ...from(source)]]
      case 'enter':
        if (c.moved) return [[unit(c.unit), ' becomes a unit', ...from(source, c.unit.cardId)]]
        if (takeOne(spoken, c.unit.cardId) || (c.unit.physicalCardId && takeOne(spoken, c.unit.physicalCardId))) return []
        return [[unit(c.unit), ' enters play', ...from(source, c.unit.cardId)]]
      case 'leave':
        return [[unit(c.unit), LEFT[c.how], ...from(source ?? damagedBy.get(c.unit.instanceId), c.unit.cardId)]]
      case 'discard':
        return c.cardIds.filter(id => !takeOne(spoken, id))
          .map(id => [ref(id, c.owner), c.owner === 'player' ? ' goes to your discard pile' : " goes to opponent's discard pile", ...from(source, id)])
      case 'reveal': {
        const shown = c.cardIds.filter(id => !takeOne(spoken, id))
        if (shown.length === 0) return []
        return [[c.player === 'player' ? 'You reveal ' : 'Opponent reveals ', ...shown.flatMap((id, n) => [...(n > 0 ? [', '] : []), ref(id, c.player)]), ...from(source)]]
      }
    }
  })
}

/**
 * The log entries for one action: its own line, then what it did, marked `outcome` so they render under
 * it. The opponent's own line is redacted, since the log is the player's view of the game.
 */
export function logEntries(before: GameState, by: PlayerId, action: Action, effects: readonly Effect[]): LogEntry[] {
  const parts = describeActionParts(before, by, action, { redact: by === 'opponent' })
  const round = before.phase === 'setup' ? 0 : before.round
  return [
    { by, text: partsText(parts), parts, round },
    ...effectLines(before, effects, parts).map(line => ({ by, text: partsText(line), parts: line, outcome: true as const, round })),
  ]
}
