import type { Action } from '../engine/actions'
import type { GameState, PendingChoice, PlayerId } from '../engine/types'
import { opponentOf, activeChoice, findChoice } from '../engine/types'
import { effectiveCost, playFromCost, smuggleTerms } from '../engine/legalMoves'
import { getCardDefinition } from '../engine/abilities'
import { upgradeHostName } from './upgradeHosts'

function unitName(state: GameState, owner: PlayerId, instanceId: string): string {
  const unit = state.players[owner].units.find(u => u.instanceId === instanceId)
  return unit ? state.cards[unit.cardId]?.name ?? unit.cardId : instanceId
}

/** Name a unit by instance id, whichever player controls it (upgrade targets). */
function anyUnitName(state: GameState, instanceId: string): string | undefined {
  for (const id of ['player', 'opponent'] as PlayerId[]) {
    const u = state.players[id].units.find(u => u.instanceId === instanceId)
    if (u) return state.cards[u.cardId]?.name ?? u.cardId
  }
  return undefined
}

/**
 * A described action, in pieces: plain text, or a reference to a specific card. The log and the
 * action prompt render card references as hover-to-zoom, colour-coded by who controls the card
 * — which needs the card's identity, and that is exactly what a flat string throws away (card
 * names are not unique: 13 unit names collide with leader names).
 */
export type DescribePart = string | { cardId: string; controller: PlayerId; text: string }

/** The plain-text form of a described action — the join of its parts. */
export function partsText(parts: DescribePart[]): string {
  return parts.map(p => (typeof p === 'string' ? p : p.text)).join('')
}

function unitRef(state: GameState, instanceId: string): DescribePart | undefined {
  for (const controller of ['player', 'opponent'] as PlayerId[]) {
    const u = state.players[controller].units.find(u => u.instanceId === instanceId)
    if (u) return { cardId: u.cardId, controller, text: state.cards[u.cardId]?.name ?? u.cardId }
  }
  return undefined
}

/** A reference to a card in hand, for describing an action that is still being composed. */
export function handCardRef(state: GameState, owner: PlayerId, handIndex: number): DescribePart | undefined {
  const cardId = state.players[owner].hand[handIndex]
  if (!cardId) return undefined
  return { cardId, controller: owner, text: state.cards[cardId]?.name ?? cardId }
}

/**
 * The tokenised form of `describeAction`. Branches that carry a card identity emit a reference;
 * everything else falls back to the plain string, so an un-converted action renders as text
 * rather than breaking. `partsText(describeActionParts(…)) === describeAction(…)` always holds
 * (pinned by test), which is what makes that fallback safe.
 */
export function describeActionParts(state: GameState, by: PlayerId, action: Action, opts: DescribeOptions = {}): DescribePart[] {
  const plain = () => [describeAction(state, by, action, opts)]

  switch (action.type) {
    case 'playUnit':
    case 'playEvent': {
      const ref = handCardRef(state, by, action.handIndex)
      const card = state.cards[state.players[by].hand[action.handIndex]]
      if (!ref || !card) return plain()
      return ['Play ', ref, ` (${effectiveCost(state, by, card)})`]
    }
    case 'playUpgrade': {
      const ref = handCardRef(state, by, action.handIndex)
      const card = state.cards[state.players[by].hand[action.handIndex]]
      if (!ref || !card) return plain()
      const targetUnit = [...state.players.player.units, ...state.players.opponent.units].find(u => u.instanceId === action.targetInstanceId)
      const target = unitRef(state, action.targetInstanceId)
      const cost = effectiveCost(state, by, card, targetUnit, undefined, action.piloting ? card.piloting : undefined)
      return ['Play ', ref, action.piloting ? ` as a Pilot (${cost})` : ` (${cost})`, ...(target ? [' on ', target] : [])]
    }
    case 'playBaseUpgrade': {
      const ref = handCardRef(state, by, action.handIndex)
      const card = state.cards[state.players[by].hand[action.handIndex]]
      if (!ref || !card) return plain()
      return ['Play ', ref, ` (${effectiveCost(state, by, card)}) on your base`]
    }
    case 'attack': {
      const attacker = unitRef(state, action.attackerId)
      if (!attacker) return plain()
      if (action.target.kind === 'base') return ['Attack base with ', attacker]
      const defender = unitRef(state, action.target.instanceId)
      return defender ? ['Attack ', defender, ' with ', attacker] : plain()
    }
    case 'deployLeader': {
      const cardId = state.players[by].leader.cardId
      const name = state.cards[cardId]?.name
      if (!name) return plain()
      const host = action.targetInstanceId ? unitRef(state, action.targetInstanceId) : undefined
      return host ? ['Deploy ', { cardId, controller: by, text: name }, ' as a Pilot on ', host] : ['Deploy ', { cardId, controller: by, text: name }]
    }
    case 'resourceCard':
    case 'setupResource': {
      // Redacted picks stay plain: a card token would leak the identity through the zoom.
      if (opts.redact) return plain()
      const ref = handCardRef(state, by, action.handIndex)
      return ref ? ['Resource ', ref] : plain()
    }
    case 'acceptChoice': {
      // The plain line already names the card; this only turns that name into a reference.
      const shown = shownCard(state, by, action)
      const [text] = plain()
      const at = shown ? text.indexOf(shown.text) : -1
      if (!shown || at === -1) return [text]
      return [text.slice(0, at), shown, text.slice(at + shown.text.length)].filter(p => p !== '')
    }
    default:
      return plain()
  }
}

type SearchDraw = Extract<PendingChoice, { kind: 'searchDraw' }>

/**
 * Whether the card a search takes is shown to both players. A search for a kind of card reveals
 * what it finds ("search for a unit, reveal it, and draw it") and a search for any card does not
 * ("search for a card and draw it"), and the choice records only which of the cards looked at were
 * eligible. So a pick counts as revealed when some card looked at was NOT eligible, which only a
 * search for a kind of card can produce. This errs towards hiding: a search for a kind that every
 * card looked at happened to match reads as private. A card resourced out of a search is face
 * down, and one discarded out of it is in a discard pile for all to see.
 */
function searchRevealsPick(choice: SearchDraw): boolean {
  if (choice.discardIt) return true
  return !choice.resourceIt && choice.eligibleIndices.length < choice.revealed.length
}

/**
 * The card an answer to a choice makes public by revealing or discarding it, for the log to link.
 * Nothing in the state records a reveal, so the choice and its answer are the only place it can be
 * read. Only answers that put the card in front of both players belong here: a reference shows the
 * card on hover, whatever the text around it says.
 */
function shownCard(state: GameState, by: PlayerId, action: Extract<Action, { type: 'acceptChoice' }>): Exclude<DescribePart, string> | undefined {
  const choice = findChoice(state, action.choiceId)
  if (!choice) return undefined
  const ref = (cardId: string | undefined, controller: PlayerId) =>
    (cardId ? { cardId, controller, text: state.cards[cardId]?.name ?? cardId } : undefined)
  const fromHand = (owner: PlayerId) => (action.handIndex === undefined ? undefined : ref(state.players[owner].hand[action.handIndex], owner))
  const fromSearch = (revealed: string[]) => (action.deckIndex === undefined ? undefined : ref(revealed[action.deckIndex], choice.controller))
  switch (choice.kind) {
    case 'revealUnitFromHand':
    case 'selectDiscard':
    case 'discardOrDamage':
      return fromHand(by)
    case 'lookAtHand':
      return fromHand(choice.target)
    case 'mayDiscardTop':
      return ref(choice.cardId, choice.deck)
    case 'search':
      return fromSearch(choice.revealed)
    case 'searchDraw':
      return searchRevealsPick(choice) ? fromSearch(choice.revealed) : undefined
    default:
      return undefined
  }
}

export interface DescribeOptions {
  /**
   * Hide hidden information (CR 1.17) in a line the other player will read. A card that goes from
   * one hidden zone to another is not named: a resource pick, a card resourced or put on a deck out
   * of a hand, and a card a search takes without revealing it (`searchRevealsPick`).
   */
  redact?: boolean
}

/** Human-readable action label — used by the action menu and the game log. */
export function describeAction(state: GameState, by: PlayerId, action: Action, opts: DescribeOptions = {}): string {
  switch (action.type) {
    case 'playUnit':
    case 'playEvent': {
      const cardId = state.players[by].hand[action.handIndex]
      const card = cardId ? state.cards[cardId] : undefined
      if (!card) return 'Play a card'
      return `Play ${card.name} (${effectiveCost(state, by, card)})`
    }
    case 'playFromDiscard': {
      // A standing permission, so the label has to say where the card is coming from: it is not in
      // the player's hand and the board gives them no other clue.
      const grant = (state.discardPlayGrants ?? [])[action.grantIndex]
      const card = grant ? state.cards[grant.cardId] : undefined
      if (!grant || !card) return 'Play a card from a discard pile'
      const where = grant.owner === by ? 'your discard pile' : "your opponent's discard pile"
      const price = grant.free ? 'free' : `${playFromCost(state, by, card, grant)}`
      const onto = action.targetInstanceId ? ` onto ${anyUnitName(state, action.targetInstanceId) ?? 'a unit'}` : ''
      return `Play ${card.name} from ${where}${onto} (${price})`
    }
    case 'useDiscardAction': {
      // The card's own ability, but all it does is play the card, so it reads as that play.
      const cardId = state.players[by].discard[action.discardIndex]
      const card = cardId ? state.cards[cardId] : undefined
      if (!card) return 'Play a card from your discard pile'
      const onto = action.targetInstanceId ? ` onto ${anyUnitName(state, action.targetInstanceId) ?? 'a unit'}` : ''
      return `Play ${card.name} from your discard pile${onto} (${playFromCost(state, by, card, {})})`
    }
    case 'playUpgrade': {
      const cardId = state.players[by].hand[action.handIndex]
      const card = cardId ? state.cards[cardId] : undefined
      if (!card) return 'Play an upgrade'
      const targetUnit = [...state.players.player.units, ...state.players.opponent.units].find(u => u.instanceId === action.targetInstanceId)
      const target = anyUnitName(state, action.targetInstanceId)
      const cost = effectiveCost(state, by, card, targetUnit, undefined, action.piloting ? card.piloting : undefined)
      return `Play ${card.name}${action.piloting ? ' as a Pilot' : ''} (${cost})${target ? ` on ${target}` : ''}`
    }
    case 'smuggle': {
      const cardId = state.players[by].resources[action.resourceIndex]?.cardId
      const card = cardId ? state.cards[cardId] : undefined
      const term = cardId ? smuggleTerms(state, by, cardId).find(t => (t.granted === true) === (action.granted === true)) : undefined
      if (!card || !term) return 'Smuggle a card'
      const onto = action.targetInstanceId ? ` onto ${anyUnitName(state, action.targetInstanceId) ?? 'a unit'}` : ''
      const choice = action.choiceId ? findChoice(state, action.choiceId) : undefined
      const costDelta = choice?.kind === 'playUsingSmuggle' ? choice.costDelta : 0
      const host = [...state.players.player.units, ...state.players.opponent.units].find(u => u.instanceId === action.targetInstanceId)
      const damage = getCardDefinition(card.id)?.smuggleDamagesFriendly
      const extra = action.costUnitId && damage ? `, ${damage} damage to ${anyUnitName(state, action.costUnitId) ?? 'a unit'}` : ''
      const via = action.granted ? ' (gained Smuggle)' : ''
      return `Smuggle ${card.name}${onto}${via} (${playFromCost(state, by, card, { altCost: term, costDelta }, host)}${extra})`
    }
    case 'playBaseUpgrade': {
      const card = state.cards[state.players[by].hand[action.handIndex]]
      if (!card) return 'Play an upgrade'
      return `Play ${card.name} (${effectiveCost(state, by, card)}) on your base`
    }
    case 'attack': {
      const attacker = unitName(state, by, action.attackerId)
      if (action.target.kind === 'base') return `Attack base with ${attacker}`
      return `Attack ${unitName(state, opponentOf(by), action.target.instanceId)} with ${attacker}`
    }
    case 'deployLeader': {
      const name = state.cards[state.players[by].leader.cardId]?.name ?? 'leader'
      return action.targetInstanceId ? `Deploy ${name} as a Pilot on ${unitName(state, by, action.targetInstanceId)}` : `Deploy ${name}`
    }
    case 'useAbility':
      return `Use ${state.cards[action.cardId]?.name ?? 'ability'}`
    case 'useLeaderAbility': {
      const name = state.cards[state.players[by].leader.cardId]?.name ?? 'leader'
      const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
      return `${name} ability${target ? ` → ${target}` : ''}`
    }
    case 'useBaseAbility': {
      if (action.cardId !== undefined) return `Use ${state.cards[action.cardId]?.name ?? 'base upgrade'}`
      const name = state.cards[state.players[by].base.cardId]?.name ?? 'base'
      return `${name} epic action`
    }
    case 'takeInitiative':
      return 'Take the initiative'
    case 'pass':
      return 'Pass'
    case 'concede':
      return 'Concede'
    case 'offerConcession':
      return 'Offer to concede'
    case 'acceptConcession':
      return 'Accept the concession'
    case 'declineConcession':
      return 'Decline the concession and play on'
    case 'skipTrigger': {
      const choice = action.choiceId ? findChoice(state, action.choiceId) : activeChoice(state)
      if (!choice) return 'Skip'
      if (choice.kind === 'payOrExhaust') return choice.orReturn ? "Don't pay (return to hand)" : "Don't pay (exhaust)"
      if (choice.kind === 'mayPlayTopFree') return "Don't play"
      if (choice.kind === 'mayDamageExhaust') return 'Decline'
      if (choice.kind === 'mayAttack' || choice.kind === 'mayAttackAnyUnit') return "Don't attack"
      if (choice.kind === 'distributeDamage' || choice.kind === 'distributeHealing' || choice.kind === 'distributeTokens' || choice.kind === 'lookAtHand' || choice.kind === 'lookAtDeckTops' || choice.kind === 'searchPlayFree' || choice.kind === 'dealOwnBaseForDiscount' || choice.kind === 'exploit' || choice.kind === 'payWith') return 'Done'
      // Acknowledging a reveal that matched nothing (#413), and passing on Reforge's search.
      if (choice.kind === 'searchDraw' || choice.kind === 'search' || choice.kind === 'searchPlayUpgrade') return 'Done'
      if (choice.kind === 'mayDoubleTokens') return "Don't"
      if (choice.kind === 'returnFriendlyUnit' || choice.kind === 'peekTopDiscard' || choice.kind === 'maySelfDamageHealBase' || choice.kind === 'mayExhaustLeaderBuffSelf') return "Don't"
      if (choice.kind === 'playUnitFromHand') return "Don't play"
      if (choice.kind === 'mayDefeatSelfSearch') return "Don't"
      if (choice.kind === 'mayDamage' || choice.kind === 'mayAdvantageEach' || choice.kind === 'selectUnitToDefeat' || choice.kind === 'selectDiscard') return 'Decline'
      if (choice.kind === 'selectUpgradeToDefeat' || choice.kind === 'playCardFrom' || choice.kind === 'selectFromDiscard') return 'Cancel'
      if (choice.kind === 'mayResourceFromHand') return "Don't resource"
      if (choice.kind === 'mayLastingBuff' || choice.kind === 'mayGiveAdvantage' || choice.kind === 'mayExhaustLeaderGiveAdvantage' || choice.kind === 'mayExhaustLeaderExhaustUnit' || choice.kind === 'mayExhaustUnit') return 'Decline'
      if (choice.kind === 'mayExhaustLeaderForAdvantage' || choice.kind === 'mayExhaustLeaderHealUnit' || choice.kind === 'mayPayToDraw' || choice.kind === 'mayDeployLeader') return "Don't"
      if (choice.kind === 'mayResourceTop' || choice.kind === 'mayPayThen') return "Don't"
      if (choice.kind === 'selectUnitThen' || choice.kind === 'selectUpgradeThen' || choice.kind === 'selectHandCardThen') return 'Decline'
      if (choice.kind === 'selectCardThen') return 'Done'
      if (choice.kind === 'maySelfDamageShield' || choice.kind === 'mayCreateToken' || choice.kind === 'mayCapture') return "Don't"
      if (choice.kind === 'damageAnyBases') return 'Done'
      if (choice.kind === 'selectPair' || choice.kind === 'selectUpgradeToReturn' || choice.kind === 'mayPlayUpgradeFree') return 'Decline'
      if (choice.kind === 'mayPayExhaustArena' || choice.kind === 'revealUnitFromHand') return "Don't"
      // Named rather than left to the generic decline: a played unit can raise several choices at
      // once, and identical buttons make it unclear which one you are turning down.
      if (choice.kind === 'support') return 'Decline support'
      if (choice.kind === 'ambush') return "Don't ambush"
      // Having looked at the revealed card (#388), the decline reads as "leave it", not "decline".
      if (choice.kind === 'mayDiscardTop') return 'Leave'
      // Declining a prevention means the damage lands, which "Decline" alone does not convey (#422).
      if (choice.kind === 'mayPreventDamage') return 'Take the damage'
      if (choice.kind === 'discardOrDamage') return 'Take the damage'
      if (choice.kind === 'mayDefeatInstead') return `Defeat ${state.cards[choice.upgradeCardId]?.name ?? 'the upgrade'}`
      // Never fall through to the kind's internal name: "Skip mayPlayUnitFromDiscard" reached
      // players (#379/#380), back when playing from a discard pile had a choice kind of its own.
      // An unlabelled decline is still a decline.
      return 'Decline'
    }
    case 'acceptChoice': {
      const choice = findChoice(state, action.choiceId)
      if (!choice) return 'Accept'
      if (choice.kind === 'payOrExhaust') return `Pay ${choice.cost}`
      if (choice.kind === 'mayResourceTop') return 'Resource the top card'
      // "Accept" said nothing about what was being accepted, on a choice the player had no reason
      // to expect at all: it interrupts on the OPPONENT's damage (#422).
      if (choice.kind === 'mayPreventDamage') {
        const price = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return price ? `Defeat ${price} to prevent ${choice.amount}` : `Prevent ${choice.amount}`
      }
      if (choice.kind === 'mayDefeatInstead') return `Defeat ${anyUnitName(state, choice.unitId) ?? 'unit'} instead`
      if (choice.kind === 'mayPlayTopFree') {
        const name = state.cards[choice.cardId]?.name ?? 'card'
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Play ${name} free${target ? ` on ${target}` : ''}`
      }
      if (choice.kind === 'mayDamageExhaust') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Deal 1 & exhaust${target ? ` ${target}` : ''}`
      }
      if (choice.kind === 'search' && action.deckIndex !== undefined) {
        const cardId = choice.revealed[action.deckIndex]
        return `Discard ${cardId ? state.cards[cardId]?.name ?? cardId : 'card'}`
      }
      if (choice.kind === 'searchDraw' && action.deckIndex !== undefined) {
        if (opts.redact && !searchRevealsPick(choice)) return choice.resourceIt ? 'Resource a card' : 'Draw a card'
        const cardId = choice.revealed[action.deckIndex]
        return `${choice.resourceIt ? 'Resource' : 'Draw'} ${cardId ? state.cards[cardId]?.name ?? cardId : 'card'}`
      }
      // Reforge: had no label at all, so its buttons read as a bare "Accept".
      if (choice.kind === 'searchPlayUpgrade' && action.deckIndex !== undefined) {
        const cardId = choice.revealed[action.deckIndex]
        return `Play ${cardId ? state.cards[cardId]?.name ?? cardId : 'card'}`
      }
      if (choice.kind === 'variableStrike') {
        const found = action.targetInstanceId ? [...state.players.player.units, ...state.players.opponent.units].find(u => u.instanceId === action.targetInstanceId) : undefined
        const amount = found && found.damage > 0 ? choice.damagedAmount : choice.undamagedAmount
        return `Deal ${amount}${found ? ` to ${anyUnitName(state, found.instanceId)}` : ''}`
      }
      if (choice.kind === 'healForAdvantage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Heal${target ? ` ${target}` : ''}`
      }
      if (choice.kind === 'mayDoubleTokens') return `Defeat ${anyUnitName(state, choice.unitId) ?? 'this unit'} \u2192 ${choice.count} more`
      if (choice.kind === 'dealOwnBaseForDiscount') return 'Deal 1 to your base'
      if (choice.kind === 'maySelfDamageHealBase') return `Deal ${choice.selfDamage} to self, heal ${choice.healBase}`
      if (choice.kind === 'mayExhaustLeaderBuffSelf') return `Exhaust leader → +${choice.power}/+${choice.hp}`
      if (choice.kind === 'returnFriendlyUnit') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Return ${target ?? 'unit'} to hand`
      }
      // #388: choosing a deck only looks at it — naming the top card here (before it is actually
      // revealed) and calling it a discard both misdescribed what this button does.
      if (choice.kind === 'peekTopDiscard' && action.baseTarget) {
        return `Look at ${action.baseTarget === by ? 'your' : "opponent's"} deck`
      }
      if (choice.kind === 'mayDiscardTop') {
        const name = state.cards[choice.cardId]?.name ?? 'card'
        return `Discard ${name}`
      }
      if (choice.kind === 'nameCard') return `Name ${action.cardName ?? 'a card'}`
      if (choice.kind === 'mayDefeatSelfSearch') return `Defeat ${anyUnitName(state, choice.unitId) ?? 'this unit'} & search`
      if (choice.kind === 'searchPlayFree' && action.deckIndex !== undefined) {
        const cardId = choice.revealed[action.deckIndex]
        return `Play ${cardId ? state.cards[cardId]?.name ?? cardId : 'card'} free`
      }
      if (choice.kind === 'mayDamage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Deal ${choice.amount}${target ? ` to ${target}` : ''}`
      }
      if (choice.kind === 'mayAdvantageEach') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Advantage${target ? ` to ${target}` : ''}`
      }
      if (choice.kind === 'selectUpgradeToDefeat') {
        const pick = choice.candidates[action.optionIndex ?? 0]
        const name = pick ? state.cards[pick.cardId]?.name ?? pick.cardId : 'upgrade'
        return `Defeat ${name}`
      }
      if (choice.kind === 'selectFromDiscard') {
        const cardId = choice.candidates[action.optionIndex ?? 0]
        return `Return ${cardId ? state.cards[cardId]?.name ?? cardId : 'card'}`
      }
      if (choice.kind === 'selectDamageTarget') {
        // The heal is the card's second sentence and lands with the damage, so the log has to name
        // it: without it Grassroots Resistance read as damage only, and the base was hit again
        // before the player could see the 3 come off (#575).
        const heal = choice.thenHealBase ? `, heal ${choice.thenHealBase} from your base` : ''
        if (action.baseTarget) return `Deal ${choice.amount} to ${action.baseTarget === by ? 'your base' : "opponent's base"}${heal}`
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Deal ${choice.amount} to ${target ?? 'unit'}${heal}`
      }
      if (choice.kind === 'selectHealTarget') {
        if (action.baseTarget) return `Heal ${choice.amount} from ${action.baseTarget === by ? 'your base' : "opponent's base"}`
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Heal ${choice.amount} from ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayExhaustLeaderHealUnit') return `Exhaust leader → heal ${choice.amount} from ${anyUnitName(state, choice.unitId) ?? 'unit'}`
      if (choice.kind === 'playUnitFromHand') {
        const cardId = action.handIndex !== undefined ? state.players[by].hand[action.handIndex] : undefined
        return `Play ${cardId ? state.cards[cardId]?.name ?? cardId : 'unit'}`
      }
      if (choice.kind === 'selectUnitToExhaust') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Exhaust ${target ?? 'unit'}`
      }
      if (choice.kind === 'payWith') {
        // The two ways to pay besides resources: a Credit token is defeated, a paying unit is exhausted.
        if (action.credits !== undefined) return `Defeat ${action.credits === 1 ? 'a Credit token' : `${action.credits} Credit tokens`} to pay`
        if (action.targetInstanceId === undefined) return 'Defeat a Credit token'
        return `Exhaust ${anyUnitName(state, action.targetInstanceId) ?? 'unit'} to pay`
      }
      if (choice.kind === 'exploit') {
        if (choice.fromDiscard) {
          const cardId = state.players[choice.controller].discard[action.optionIndex ?? -1]
          return `Bottom ${cardId ? state.cards[cardId]?.name ?? cardId : 'card'}`
        }
        if (choice.resources) {
          const resource = state.players[choice.controller].resources[action.optionIndex ?? -1]
          return `Defeat ${resource ? state.cards[resource.cardId]?.name ?? 'resource' : 'resource'}`
        }
        // The two standing ways to pay: a Credit token is defeated, a unit that pays as a resource is exhausted.
        if (choice.credit) return 'Defeat a Credit token'
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        if (choice.droids) return `Exhaust ${target ?? 'unit'} to pay`
        return choice.damage === undefined ? `Exploit ${target ?? 'unit'}` : `Deal ${choice.damage} to ${target ?? 'unit'}`
      }
      if (choice.kind === 'playCardFrom') {
        const pick = choice.candidates[action.optionIndex ?? 0]
        return `Play ${pick ? state.cards[pick.cardId]?.name ?? pick.cardId : 'card'}`
      }
      if (choice.kind === 'attachPlayedCard') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Attach ${state.cards[choice.cardId]?.name ?? choice.cardId} to ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayResourceFromHand') {
        if (opts.redact) return 'Resource a card'
        const cardId = action.handIndex !== undefined ? state.players[by].hand[action.handIndex] : undefined
        return `Resource ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
      }
      if (choice.kind === 'selectDiscard' || choice.kind === 'discardOrDamage') {
        const cardId = action.handIndex !== undefined ? state.players[by].hand[action.handIndex] : undefined
        return `Discard ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
      }
      if (choice.kind === 'distributeDamage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Deal 1${target ? ` to ${target}` : ''}`
      }
      if (choice.kind === 'distributeHealing') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : action.baseTarget === by ? 'your base' : action.baseTarget ? "opponent's base" : undefined
        return `Heal 1${target ? ` from ${target}` : ''}`
      }
      if (choice.kind === 'distributeIndirectDamage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : action.baseTarget === by ? 'your base' : action.baseTarget ? "opponent's base" : undefined
        return `Assign 1${target ? ` to ${target}` : ''}`
      }
      if (choice.kind === 'distributeTokens') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        const tokenName = state.cards[choice.token]?.name ?? 'token'
        return `${tokenName}${target ? ` to ${target}` : ''}`
      }
      if (choice.kind === 'lookAtHand') {
        const cardId = action.handIndex !== undefined ? state.players[choice.target].hand[action.handIndex] : undefined
        return `Discard ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
      }
      if (choice.kind === 'mayExhaustLeaderForAdvantage') return `Exhaust leader → Advantage to ${anyUnitName(state, choice.unitId) ?? 'unit'}`
      if (choice.kind === 'mayPayToDraw') {
        const cards = choice.draw === 1 ? 'a card' : `${choice.draw} cards`
        return choice.cost > 0 ? `Pay ${choice.cost}, draw ${cards}` : `Draw ${cards}`
      }
      if (choice.kind === 'mayDeployLeader') return `Deploy ${state.cards[state.players[by].leader.cardId]?.name ?? 'leader'}`
      if (choice.kind === 'maySelfDamageShield') {
        const self = anyUnitName(state, choice.selfId)
        const target = anyUnitName(state, choice.targetId)
        return `${choice.amount} damage to ${self ?? 'this unit'} → Shield to ${target ?? 'it'}`
      }
      if (choice.kind === 'damageAnyBases' && action.baseTarget) {
        return `${choice.heal ? 'Heal' : 'Deal'} ${choice.amount} ${choice.heal ? 'from' : 'to'} ${action.baseTarget === by ? 'your base' : "opponent's base"}`
      }
      if (choice.kind === 'chooseDiscardFate') {
        const name = state.cards[choice.cardId]?.name ?? 'card'
        return (action.optionIndex ?? 0) === 0 ? `Bottom ${name}, heal ${choice.heal}` : `Return ${name} to hand`
      }
      // The verb comes from `mode`, which is what the engine actually applies to both units. It
      // used to come from the STAGE, so Diplomatic Pageantry (exhaust) promised to "Sacrifice" and
      // then "Defeat" (#387). The target name already distinguishes the two picks.
      if (choice.kind === 'selectPair') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : 'unit'
        return `${choice.mode === 'exhaust' ? 'Exhaust' : 'Defeat'} ${target}`
      }
      if (choice.kind === 'selectUpgradeToReturn') {
        const pick = choice.candidates[action.optionIndex ?? 0]
        const name = pick ? state.cards[pick.cardId]?.name : undefined
        const host = pick ? upgradeHostName(state, pick.unitId) : undefined
        return `Return ${name ?? 'upgrade'}${host ? ` from ${host}` : ''}`
      }
      if (choice.kind === 'selectUpgradeThen') {
        const pick = choice.candidates[action.optionIndex ?? 0]
        const name = pick ? state.cards[pick.cardId]?.name : undefined
        const host = pick ? upgradeHostName(state, pick.unitId) : undefined
        return `Choose ${name ?? 'upgrade'}${host ? ` on ${host}` : ''}`
      }
      if (choice.kind === 'selectCardThen') {
        const cardId = choice.candidates[action.optionIndex ?? 0]
        return `Choose ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
      }
      if (choice.kind === 'choosePlayerThen') return (action.optionIndex ?? 0) === 1 ? 'Choose yourself' : 'Choose your opponent'
      if (choice.kind === 'chooseArenaThen') return (action.optionIndex ?? 0) === 1 ? 'Space arena' : 'Ground arena'
      if (choice.kind === 'selectHandCardThen') {
        // Where the card goes is the card's own business (a discard, a play, the top of a deck, a
        // resource), so the pick is not named to the other player. A discard or a play is public
        // and shows in what the action changed.
        if (opts.redact) return 'Choose a card'
        const cardId = action.handIndex !== undefined ? state.players[by].hand[action.handIndex] : undefined
        return `Choose ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
      }
      if (choice.kind === 'mayPlayUpgradeFree') {
        const name = state.cards[choice.cardId]?.name ?? 'upgrade'
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Play ${name} free on ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayPayExhaustArena') {
        return `Pay ${choice.cost}, exhaust ${(action.optionIndex ?? 0) === 0 ? 'ground' : 'space'}`
      }
      if (choice.kind === 'revealUnitFromHand' && action.handIndex !== undefined) {
        const cardId = state.players[by].hand[action.handIndex]
        return `Reveal ${state.cards[cardId]?.name ?? 'card'}`
      }
      if (choice.kind === 'mayCapture') return `Capture ${state.cards[choice.cardId]?.name ?? 'card'}`
      if (choice.kind === 'mayCreateToken') {
        const tokenName = state.cards[choice.token]?.name ?? 'token'
        return `Create ${choice.count > 1 ? `${choice.count} ${tokenName}s` : `a ${tokenName}`}`
      }
      if (choice.kind === 'selectUnitToDefeat') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Defeat ${target ?? 'unit'}`
      }
      if (choice.kind === 'selectUniqueToDefeat') {
        const pick = choice.candidates[action.optionIndex ?? 0]
        const host = pick ? upgradeHostName(state, pick.unitId) : undefined
        return `Defeat the copy${host ? ` on ${host}` : ''}`
      }
      if (choice.kind === 'selectUniqueUnitToDefeat') {
        const pick = action.optionIndex === undefined ? undefined : choice.upgradeCandidates?.[action.optionIndex]
        if (pick) {
          const host = upgradeHostName(state, pick.unitId)
          return `Defeat the copy${host ? ` on ${host}` : ''}`
        }
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Defeat ${target ?? 'the duplicate'}`
      }
      if (choice.kind === 'opponentGivesAdvantage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `${choice.count} Advantage to ${target ?? 'unit'}`
      }
      if (choice.kind === 'multiPick') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        if (choice.spec.mode === 'defeatForToken' || choice.spec.mode === 'defeat') return `Defeat ${target ?? 'unit'}`
        if (choice.spec.mode === 'dealEach') return `Deal ${choice.spec.amount} to ${target ?? 'unit'}`
        return `Advantage to ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayGiveTokens') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        const tokenName = state.cards[choice.token]?.name ?? 'token'
        return `${choice.count > 1 ? `${choice.count} ` : ''}${tokenName}${choice.count > 1 ? 's' : ''} to ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayLastingBuff') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        const buff = [choice.power || choice.hp ? `+${choice.power ?? 0}/+${choice.hp ?? 0}` : '', ...(choice.keywords ?? []).map(k => k.name)].filter(Boolean).join(' & ')
        return `Give ${target ?? 'unit'} ${buff} this phase`
      }
      if (choice.kind === 'mayGiveAdvantage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Advantage${target ? ` to ${target}` : ''}`
      }
      if (choice.kind === 'mayExhaustLeaderGiveAdvantage') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Exhaust leader → Advantage to ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayExhaustLeaderExhaustUnit') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Exhaust leader → exhaust ${target ?? 'unit'}`
      }
      if (choice.kind === 'mayExhaustUnit') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Exhaust ${target ?? 'unit'}`
      }
      if (choice.kind === 'chooseOne') return choice.options[action.optionIndex ?? 0]?.label ?? 'Choose'
      // Choose Your Path: name the mode, not "Accept". The modes are engine keys, so they are
      // spelled out here rather than shown raw.
      if (choice.kind === 'chooseMode') {
        const mode = choice.modes[action.optionIndex ?? 0]
        if (choice.labels) return choice.labels[action.optionIndex ?? 0] ?? 'Choose'
        if (mode === 'healBase') return 'Heal 5 from your base'
        if (mode === 'mandoToken') return 'Create a Mandalorian token'
        if (mode === 'readyResource') return 'Ready a resource'
        if (mode === 'exhaustUnit') return 'Exhaust a unit'
        return 'Choose'
      }
      // Treacherous Minefield: two arenas, two buttons. Unlabelled they were both "Accept", which
      // read as one button per unit (#379).
      if (choice.kind === 'selectArenaToGrant') {
        return `Mine the ${(action.optionIndex ?? 0) === 0 ? 'ground' : 'space'} arena`
      }
      if (choice.kind === 'chooseNumber') return `Choose ${action.optionIndex ?? 0}`
      if (choice.kind === 'selectUnitToSteal') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Take control of ${target ?? 'unit'}`
      }
      if (choice.kind === 'selectUnitToReady') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Ready ${target ?? 'unit'}`
      }
      if (choice.kind === 'selectUnitToReturn') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Return ${target ?? 'unit'} to hand`
      }
      if (choice.kind === 'mayPayThen') {
        const cost = choice.revealEvent ? 'Reveal an event' : choice.damageSelf ? `Take ${choice.damageSelf} damage` : choice.cost > 0 ? `Pay ${choice.cost}` : undefined
        return cost ? `${cost}, ${choice.text}` : choice.text.charAt(0).toUpperCase() + choice.text.slice(1)
      }
      if (choice.kind === 'selectUnitThen') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Choose ${target ?? 'unit'}`
      }
      if (choice.kind === 'selectFriendlyUnit') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Choose ${target ?? 'unit'}`
      }
      if (choice.kind === 'enterAsCopy') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Enter play as a copy of ${target ?? 'unit'}`
      }
      if (choice.kind === 'selectDistributeSource') {
        const target = action.targetInstanceId ? anyUnitName(state, action.targetInstanceId) : undefined
        return `Take from ${target ?? 'unit'}`
      }
      return 'Accept'
    }
    case 'resourceCard': {
      if (opts.redact) return 'Resource a card'
      const cardId = state.players[by].hand[action.handIndex]
      return `Resource ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
    }
    case 'skipResource':
      return "Don't resource"
    case 'mulligan':
      return 'Mulligan'
    case 'keepHand':
      return 'Keep hand'
    case 'setupResource': {
      if (opts.redact) return 'Resource a card'
      const cardId = state.players[by].hand[action.handIndex]
      return `Resource ${cardId ? state.cards[cardId]?.name ?? cardId : 'a card'}`
    }
  }
}
