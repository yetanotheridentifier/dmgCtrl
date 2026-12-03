import type { Action } from './actions'
import type { AspectWaiver, AttackerFilter, CapturedCard, DiscardPlayGrant, EngineCard, GameState, HandCardRef, KeywordInstance, PendingChoice, PlayFromRef, PlayFromZone, PlayerId, UnitState } from './types'
import { opponentOf, hasPendingChoices, plotCostDelta, pushChoice, isFortify, isUniqueDefeat, upgradeSideId } from './types'
import { readyResourceCount } from './resources'
import { canPay, payable, unitCostPayers, usableCreditTokens, payWithAffordable, payWithCreditRange, payWithUnits } from './payment'
import { cardHasTrait, grantMatches, keywordValue, unitHasKeyword, unitCannotAttack,unitCannotAttackBases, unitCannotBeAttacked, unitAttacksEitherArena, unitHasTrait, isLeaderUnit } from './keywords'
import { abilityCardIds, cardAbilitiesBlanked, getCardDefinition, unitActionAbilities, actionAbilityKey, leaderActions, leaderAbilitiesBlanked, baseEpicAction, usableBaseActions } from './abilities'
import { friendlyCreditTokens, discloseRemaining, hasForceToken } from './effects'
import './cardDefinitions' // side effect: registers all real card behaviours

type AttackTarget = Extract<Action, { type: 'attack' }>['target']

/**
 * Everything `attacker` may legally attack: the enemy units, whether Sentinel locks the attack onto
 * them, and whether the enemy base is a legal target. Sentinel forces the attack; "can't be attacked"
 * (`unitCannotBeAttacked`, Hidden included) removes a unit as a target; Saboteur ignores Sentinel.
 *
 * **`canAttackBase` lives here because it is a targeting rule like the others.** Two separate things
 * close the base off: Sentinel forcing, and "can't attack bases" (Wicket). Only the first used to
 * travel with the target list, so every site that offered an attack re-derived base legality from
 * `sentinelLocked` alone, and the three that were not the action phase dropped the Wicket half.
 *
 * `owner` is who controls `attacker`, defaulting to the active player, which is every rules call
 * site. It is explicit so the AI can ask the same question of BOTH seats when reading the race
 * (#395): whether a unit's damage can actually reach a base is exactly this calculation, and a
 * second copy of it in the AI would drift from the rules the way the ability lookups did in #417.
 */
export function enemyAttackTargets(state: GameState, attacker: UnitState, owner: PlayerId = state.activePlayer): { targets: UnitState[]; sentinelLocked: boolean; canAttackBase: boolean } {
  // "This unit can't attack" (Loth-Wolf): no unit and no base, so every source of an attack drops it
  // together. It is a targeting answer like the others, which is why it lives here and not at the
  // five call sites.
  if (unitCannotAttack(state, attacker)) return { targets: [], sentinelLocked: false, canAttackBase: false }
  const enemy = state.players[opponentOf(owner)]
  // Normally same-arena only; Red Leader reaches either arena.
  const inRange = unitAttacksEitherArena(state, attacker) ? enemy.units : enemy.units.filter(e => e.arena === attacker.arena)
  // "Can't be attacked" (Hidden, Tatooine Repulsor Train, Cassian Andor ...) removes a unit entirely,
  // including as a forced Sentinel target; each protection carries its own Sentinel exception.
  const attackable = inRange.filter(e => !unitCannotBeAttacked(state, e))
  // **Sentinel forces only from the attacker's OWN arena**, because it reads "Enemy units in this
  // arena must attack a Sentinel when they attack you": the forcing is scoped by where the attacker
  // STANDS, not by what it can reach. The arena filter is a no-op for an ordinary attacker, whose
  // targets are same-arena already, and matters only for a unit that reaches across (Red Leader).
  // Without it, widening the target list also widened the lock, and a ground Sentinel took the base
  // away from a space attacker while the space lane was open.
  const sentinels = attackable.filter(e => e.arena === attacker.arena && unitHasKeyword(state, e, 'Sentinel'))
  const sentinelLocked = sentinels.length > 0 && !unitHasKeyword(state, attacker, 'Saboteur')
  return {
    targets: sentinelLocked ? sentinels : attackable,
    sentinelLocked,
    canAttackBase: !sentinelLocked && !unitCannotAttackBases(state, attacker),
  }
}

/**
 * Whether `owner`'s units may attack a base while using Ambush (Fett's Firespray). Ambush otherwise
 * reads "attack an enemy unit", so the base is never on offer.
 */
export function ambushAttacksBases(state: GameState, owner: PlayerId): boolean {
  return state.players[owner].units.some(u => abilityCardIds(state, u).some(id => getCardDefinition(id)?.ambushAttacksBases?.(state, u) ?? false))
}

/** Whether an Ambush by `unit` has anything to attack: an enemy unit, or the base where `ambushAttacksBases` allows it. */
export function ambushHasTarget(state: GameState, unit: UnitState, owner: PlayerId = state.activePlayer): boolean {
  const { targets, canAttackBase } = enemyAttackTargets(state, unit, owner)
  return targets.length > 0 || (canAttackBase && ambushAttacksBases(state, owner))
}

/**
 * Whether `unit` may be the attacker for an "attack with a … unit" (Pounce: a Creature; Desperate
 * Attack: a damaged unit). Ready, unless `exhausted` lets an exhausted unit attack too. Only who may
 * attack: what it may hit is `attackMoves`.
 */
export function eligibleAttacker(state: GameState, unit: UnitState, filter: AttackerFilter = {}, exhausted = false): boolean {
  if (unit.exhausted && !exhausted) return false
  if (filter.only && !filter.only.includes(unit.instanceId)) return false
  if (filter.exclude?.includes(unit.instanceId)) return false
  if (filter.trait && !unitHasTrait(state, unit, filter.trait)) return false
  if (filter.arena && unit.arena !== filter.arena) return false
  if (filter.damaged && unit.damage === 0) return false
  if (filter.nonLeader && isLeaderUnit(state, unit)) return false
  if (filter.unique && !state.cards[unit.cardId]?.unique) return false
  return true
}

/**
 * Whether `unit` could make at least one attack, lent `grantCardId` for it. A card lending "can't
 * attack bases" closes the base off, so this asks with the grant rather than without.
 */
export function canAttackSomething(state: GameState, unit: UnitState, grantCardId?: string): boolean {
  return attackMoves(state, unit, { grantCardId }).length > 0
}

/** What an "attack with a … unit" offers: who may attack, what they are lent, and whether it is optional. */
export interface AttackOffer {
  attacker?: AttackerFilter
  exhausted?: boolean
  grantCardId?: string
  optional?: boolean
}

/**
 * Raise an "attack with a unit" choice for `owner`, or nothing when no eligible unit could attack.
 * A mandatory choice with no legal attack would leave the player no move at all, so the gate is the
 * same enumeration `choiceMoves` offers from.
 */
export function offerAttack(state: GameState, owner: PlayerId, id: string, offer: AttackOffer = {}): GameState {
  const able = state.players[owner].units.some(u =>
    eligibleAttacker(state, u, offer.attacker, offer.exhausted) && canAttackSomething(state, u, offer.grantCardId))
  if (!able) return state
  return pushChoice(state, {
    kind: 'mayAttackAnyUnit', id, controller: owner, restore: 0,
    ...(offer.optional ? { optional: true } : {}),
    ...(offer.grantCardId ? { grantCardId: offer.grantCardId } : {}),
    ...(offer.attacker ? { attacker: offer.attacker } : {}),
    ...(offer.exhausted ? { exhausted: true } : {}),
  })
}

/**
 * Every attack `attacker` may legally make, as moves.
 *
 * The single enumeration behind all five sources of an attack: the action phase, Ambush, Support and
 * the two "attack with a unit" choices. They differ only in which units are candidates and in what
 * they lend the attacker, never in what a given attacker may hit, so the target rules are asked once
 * here rather than copied per site.
 *
 * - `choiceId` names the choice this attack answers, and is absent for a plain action-phase attack.
 * - `grantCardId` lends the attacker another card's abilities for the attack (the Support source, or
 *   a rider event's carrier), so granted keywords shape the legal targets exactly as `resolve` will
 *   apply them.
 * - `includeBase` is false for Ambush, which reads "attack an enemy unit" and never offers the base.
 */
function attackMoves(
  state: GameState,
  attacker: UnitState,
  { choiceId, grantCardId, includeBase = true }: { choiceId?: string; grantCardId?: string; includeBase?: boolean } = {},
): Action[] {
  const withGrant = grantCardId ? { ...attacker, grantedAbilityCardIds: [grantCardId] } : attacker
  const { targets, canAttackBase } = enemyAttackTargets(state, withGrant)
  const move = (target: AttackTarget): Action =>
    ({ type: 'attack', attackerId: attacker.instanceId, target, ...(choiceId ? { choiceId } : {}) })
  const moves = targets.map(e => move({ kind: 'unit', instanceId: e.instanceId }))
  if (includeBase && canAttackBase) moves.push(move({ kind: 'base' }))
  return moves
}

/**
 * Why `playerId`'s leader may not deploy now, or `undefined` when it may: the one gate the legal moves,
 * the AI, the bench and the leader menu's reason read. Not once it is deployed, nor once the epic
 * action is spent (a defeated leader does not redeploy, CR 3.4.5). Then, by default, CONTROLLING
 * resources equal to the leader's cost (CR 2.6.1: controlled, not spent, so exhausted ones count); or a
 * custom `deployCondition` (Bo-Katan); or the leader's own printed `deploy`, whose costs must be payable
 * and whose resource count must hold. A `deploy` that is an ordinary Action (Admiral Trench, Bail
 * Organa) does not spend the epic action, so it is not barred by a spent one.
 */
export function deployBlockedBy(state: GameState, playerId: PlayerId): string | undefined {
  const { leader, resources, hand } = state.players[playerId]
  const card = state.cards[leader.cardId]
  if (!card || leader.deployed) return 'Already deployed'
  const def = getCardDefinition(leader.cardId)
  const deploy = def?.deploy
  if (leader.epicActionUsed && !deploy?.action) return 'Already deployed this game'
  if (deploy) {
    if (deploy.exhaust && leader.exhausted) return 'Your leader is exhausted'
    if (resources.length < (deploy.controls ?? 0)) return `Needs ${deploy.controls} resources; you have ${resources.length}`
    if (hand.length < (deploy.discard ?? 0)) return `Discards ${deploy.discard} cards to deploy; you have ${hand.length}`
    const cost = deploy.cost ?? 0
    return canPay(state, playerId, cost) ? undefined : `Costs ${cost} to deploy; you can pay ${payable(state, playerId)}`
  }
  if (def?.deployCondition) return def.deployCondition(state, playerId) ? undefined : 'Not available now'
  return resources.length >= card.cost ? undefined : `Needs ${card.cost} resources; you have ${resources.length}`
}

/** Whether `playerId`'s leader may deploy now: see `deployBlockedBy`. */
export function leaderCanDeploy(state: GameState, playerId: PlayerId): boolean {
  return deployBlockedBy(state, playerId) === undefined
}

/**
 * Whether the Pilot card `cardId` may be attached to `host` as an upgrade: the host is a Vehicle with
 * room for a Pilot. A Vehicle takes one Pilot, plus one for each `extraPilots` among its abilities
 * (Millennium Falcon); a card whose upgrade side `ignoresPilotLimit` goes on regardless (R2-D2).
 * "Friendly" is the caller's to check, since a few cards attach a Pilot to an enemy Vehicle.
 */
export function canTakePilot(state: GameState, host: UnitState, cardId: string): boolean {
  if (!unitHasTrait(state, host, 'Vehicle')) return false
  if (getCardDefinition(upgradeSideId(cardId))?.ignoresPilotLimit) return true
  const pilots = host.upgrades.filter(up => cardHasTrait(state, up.cardId, 'Pilot')).length
  const room = 1 + abilityCardIds(state, host).reduce((n, id) => n + (getCardDefinition(id)?.extraPilots ?? 0), 0)
  return pilots < room
}

/** The aspect icons `playerId` has while paying costs: leader, base, and units that provide theirs. */
function providedAspects(state: GameState, playerId: PlayerId): string[] {
  const p = state.players[playerId]
  const provided: string[] = [
    // A leader whose aspects depend on its face (Chancellor Palpatine // Darth Sidious) says which.
    ...(getCardDefinition(p.leader.cardId)?.leaderAbilities?.aspects?.(state, playerId) ?? state.cards[p.leader.cardId]?.aspects ?? []),
    ...(state.cards[p.base.cardId]?.aspects ?? []),
  ]
  // A unit may provide its aspect icons while its controller pays costs — The Darksaber.
  for (const u of p.units) {
    for (const cardId of abilityCardIds(state, u)) {
      provided.push(...(getCardDefinition(cardId)?.providesAspects?.(state, u) ?? []))
    }
  }
  return provided
}

/**
 * The aspect penalty alone on a cost printed with `aspects` that is not a play (Asajj Ventress's
 * "pay 5 resources" with her icons): 2 per icon `playerId` does not provide, matched as a multiset.
 */
export function aspectPenalty(state: GameState, playerId: PlayerId, aspects: string[]): number {
  const provided = providedAspects(state, playerId)
  return aspects.reduce((sum, icon) => {
    const i = provided.indexOf(icon)
    if (i === -1) return sum + 2
    provided.splice(i, 1)
    return sum
  }, 0)
}

/**
 * Effective cost of playing a card, including the aspect penalty (CR 8.1):
 * +2 resources per aspect icon on the card beyond those provided by the
 * player's leader and base. Icons match as a multiset — a doubled icon on a
 * card needs two provided copies to avoid the penalty.
 *
 * `altCost` swaps in an alternate printed cost and aspect list (Smuggle: `card.smuggle`), so a play
 * priced against a bracket other than the card's own reads its cost and checks its aspects there
 * instead — every other modifier below (cost modifiers, discounts, grants, surcharges, halving)
 * still applies on top, since none of them are specific to which printed cost started the sum.
 */
export function effectiveCost(state: GameState, playerId: PlayerId, card: EngineCard, target?: UnitState, waive?: AspectWaiver, altCost?: { cost: number; aspects: string[] }): number {
  const p = state.players[playerId]
  const provided = providedAspects(state, playerId)
  let penalty = 0
  // The card's own cost abilities, unless it has lost them (a name Galen Erso has named).
  const own = cardAbilitiesBlanked(state, card.id, playerId) ? undefined : getCardDefinition(card.id)
  const ignored = own?.ignoresOwnAspectPenalty?.(state, playerId, target) ?? []
  // Penalties this particular play forgives (`playCardFrom`'s `waive`), as distinct from the card's
  // own standing waiver above. "Ignoring 1 of its … penalties" forgives the first match only, so it
  // is tracked as it goes rather than applied to the total.
  let oneLeft = waive !== undefined && 'aspects' in waive && waive.one === true
  const waived = (icon: string): boolean => {
    if (waive === undefined) return false
    if ('all' in waive) return true
    if (!waive.aspects.includes(icon)) return false
    if (waive.one !== true) return true
    if (!oneLeft) return false
    oneLeft = false
    return true
  }
  for (const icon of altCost?.aspects ?? card.aspects) {
    const i = provided.indexOf(icon)
    if (i === -1) {
      if (!ignored.includes(icon) && !waived(icon)) penalty += 2
    } else {
      provided.splice(i, 1)
    }
  }
  // Card-specific cost modifiers (e.g. −1 on an Imperial/Mandalorian unit).
  const modifier = own?.costModifier?.(state, playerId, target) ?? 0
  // Units in play that discount cards their controller plays, or waive the aspect penalty
  // (Pit Droid Team / Peli Motto). Distinct from `costModifier`, which lives on the played card.
  let discount = 0
  let waivePenalty = false
  const discountCtx = { owner: playerId, card, target }
  // An undeployed leader's own waiver (Hera Syndulla); once deployed, the leader unit's hooks below apply.
  if (!p.leader.deployed && !leaderAbilitiesBlanked(state, playerId) && getCardDefinition(p.leader.cardId)?.leaderAbilities?.waivesAspectPenalty?.(state, playerId, discountCtx)) waivePenalty = true
  for (const u of p.units) {
    for (const cid of abilityCardIds(state, u)) {
      const def = getCardDefinition(cid)
      discount += def?.costDiscount?.(state, u, discountCtx) ?? 0
      if (def?.waivesAspectPenalty?.(state, u, discountCtx)) waivePenalty = true
    }
  }
  if (p.discard.some(cid => getCardDefinition(cid)?.waivesAspectPenaltyFromDiscard?.(state, discountCtx))) waivePenalty = true
  // Units an OPPONENT controls that change what this player pays (Del Meeko's +1 on each event).
  // Kept apart from `costDiscount` because that hook is only ever asked about its own controller's
  // payments, and a card reaching across the table has to say so.
  for (const u of state.players[opponentOf(playerId)].units) {
    for (const cid of abilityCardIds(state, u)) {
      discount += getCardDefinition(cid)?.enemyCostDelta?.(state, u, discountCtx) ?? 0
    }
  }
  if (waivePenalty) penalty = 0
  // "Your next unit …" cost grants that match this card — Mouse Droid's −1 to the next Imperial.
  const grantDelta = (p.nextUnitGrants ?? []).reduce((sum, g) => sum + (grantMatches(card, g, state, playerId) ? (g.costDelta ?? 0) : 0), 0)
  // A card an OPPONENT's unit has named for a surcharge costs that much more to play (Qi'ra).
  const surcharge = state.players[opponentOf(playerId)].units.reduce(
    (sum, u) => sum + (u.namedCard === card.name ? u.namedCardSurcharge ?? 0 : 0), 0)
  const total = Math.max(0, (altCost?.cost ?? card.cost) + penalty + modifier + grantDelta + discount + surcharge)
  // "While paying costs, you pay half as many resources, rounded up" (The Starhawk) — last, because
  // it halves what is actually owed rather than the printed cost.
  const halved = p.units.some(u => abilityCardIds(state, u).some(cid => getCardDefinition(cid)?.halvesCosts?.(state, u, playerId) ?? false))
  return halved ? Math.ceil(total / 2) : total
}

/**
 * The terms of an `exploit` step: how many may be chosen, what each saves, and what befalls them.
 * `resources` makes the picks ready resources rather than units (Greater Sarlacc), and `fromDiscard`
 * unit cards in the discard pile costing at most `maxCost` (Vernestra Rwoh).
 */
export interface ExploitTerms { limit: number; discount: number; damage?: number; resources?: boolean; fromDiscard?: boolean; maxCost?: number; credit?: boolean; creditGrant?: KeywordInstance[]; droids?: boolean }

/**
 * Where in `playerId`'s discard pile the unit cards costing at most `maxCost` are: the picks Vernestra
 * Rwoh's additional cost offers. By index rather than by card id, since a pile can hold two copies of
 * one card and each is a separate pick.
 */
export function discardUnitPicks(state: GameState, playerId: PlayerId, maxCost: number): number[] {
  return state.players[playerId].discard.flatMap((cardId, i) => {
    const card = state.cards[cardId]
    return card?.type === 'unit' && card.cost <= maxCost ? [i] : []
  })
}

/**
 * Whether playing `card` from hand asks for units to exploit first, and on what terms, or `undefined`
 * when it does not.
 *
 * Exploit X (CR 7.5.16) is the printed numeral plus any Exploit the card gains as it is played
 * (instances stack, 7.5.16.b): a "next card you play" grant, or `extra` from the ability doing the
 * playing (Count Dooku). The Marauder's `whilePlaying` is the same step on its own terms, and Greater
 * Sarlacc's on ready resources. Either way the limit is capped at what there is to pick, so a step is
 * never offered with nothing to pick.
 */
export function exploitTerms(state: GameState, playerId: PlayerId, card: EngineCard, extra = 0): ExploitTerms | undefined {
  // A card that has lost its abilities (a name Galen Erso has named) has neither step nor printed Exploit.
  const blanked = cardAbilitiesBlanked(state, card.id, playerId)
  const own = blanked ? undefined : getCardDefinition(card.id)?.whilePlaying
  if (own && 'fromDiscard' in own) {
    const there = discardUnitPicks(state, playerId, own.fromDiscard.maxCost).length
    return there > 0
      ? { limit: Math.min(own.fromDiscard.limit, there), discount: 0, fromDiscard: true, maxCost: own.fromDiscard.maxCost }
      : undefined
  }
  if (own && 'resources' in own) {
    const readyNow = readyResourceCount(state.players[playerId])
    return readyNow > 0 ? { limit: readyNow, discount: own.discount, resources: true } : undefined
  }
  const units = state.players[playerId].units.length
  if (own) return units > 0 ? { limit: units, discount: own.discount, damage: own.damage } : undefined
  const granted = (state.players[playerId].nextUnitGrants ?? [])
    .reduce((sum, g) => sum + (grantMatches(card, g, state, playerId) ? g.exploit ?? 0 : 0), 0)
  const x = (blanked ? 0 : keywordValue(state, card.id, 'Exploit')) + granted + extra
  if (x > 0 && units > 0) return { limit: Math.min(x, units), discount: 2 }
  return undefined
}

/**
 * The terms for a card that raises the Credit step itself, so as to hear whether a token was defeated
 * paying for it (Jabba the Hutt: "If you defeated a Credit while paying its cost, that unit gains
 * Ambush"). Every other payment asks through the paying step in `payment.ts`, which no card declares.
 *
 * This step is built for one kind of pick: a player with paying units (Vuutun Palaa's Droids) is
 * offered those, and otherwise their usable Credit tokens.
 */
export function creditExploitTerms(state: GameState, playerId: PlayerId): ExploitTerms | undefined {
  const payers = unitCostPayers(state, playerId)
  if (payers.length > 0) return { limit: payers.length, discount: 1, droids: true }
  const held = usableCreditTokens(state, playerId)
  return held > 0 ? { limit: held, discount: 1, credit: true } : undefined
}

/**
 * Exploit (CR 7.5.16), and The Marauder's step of the same shape: before anything is paid, ask for
 * the friendly units, one at a time. The card stays in hand until the step finishes, since nothing
 * else happens in between. The choice is the card's own, so its prompt can name it. `resolve` answers
 * it; an ability doing the playing (Count Dooku) raises it here too.
 */
export function raiseExploit(state: GameState, owner: PlayerId, cardId: string, handIndex: number, terms: ExploitTerms): GameState {
  return pushChoice(state, {
    kind: 'exploit', id: `exploit-${cardId}`, controller: owner, cardId, handIndex, picks: [],
    limit: terms.limit, discount: terms.discount, ...(terms.damage !== undefined ? { damage: terms.damage } : {}),
    ...(terms.resources ? { resources: true } : {}),
    ...(terms.fromDiscard ? { fromDiscard: true, maxCost: terms.maxCost } : {}),
    ...(terms.credit ? { credit: true } : {}),
    ...(terms.credit && terms.creditGrant ? { creditGrant: terms.creditGrant } : {}),
    ...(terms.droids ? { droids: true } : {}),
    source: { cardId, controller: owner },
  })
}

/**
 * Whether `card` can be played from hand at all: its effective cost less what its exploit step could
 * save (CR 6.2.3.e, decreases after increases, floored at 0) fits the ready resources, since the picks
 * are made as part of paying. Units exploited cost nothing to pay with, so the most the step could
 * save is the case to read. Each ready resource defeated (Greater Sarlacc) is one fewer to pay with,
 * so there every number of picks is tried.
 */
export function canAffordFromHand(state: GameState, playerId: PlayerId, card: EngineCard, extra = 0): boolean {
  const terms = exploitTerms(state, playerId, card, extra)
  const cost = effectiveCost(state, playerId, card)
  // What is left after the card's own step is paid through the door, so Credit tokens and paying units count.
  const readyNow = payable(state, playerId)
  if (!terms) return cost <= readyNow
  if (!terms.resources) return Math.max(0, cost - terms.limit * terms.discount) <= readyNow
  for (let k = 0; k <= terms.limit; k++) if (Math.max(0, cost - k * terms.discount) <= readyNow - k) return true
  return false
}

/**
 * The other hand cards `playerId` may discard instead of paying for the card at `handIndex`
 * (`discardInsteadOfCost`, Bamboozle), or none for a card without that alternative.
 */
export function discardForCostIndices(state: GameState, playerId: PlayerId, handIndex: number): number[] {
  const hand = state.players[playerId].hand
  const test = cardAbilitiesBlanked(state, hand[handIndex], playerId) ? undefined : getCardDefinition(hand[handIndex])?.discardInsteadOfCost
  if (!test) return []
  // A hand entry with no card (a search's modelled draw) is never a candidate.
  return hand.flatMap((id, i) => {
    const card = state.cards[id]
    return i !== handIndex && card && test(card) ? [i] : []
  })
}

/**
 * What an `exploit` step leaves to pay with its picks so far. The cost is read before the chosen units
 * go, so a unit that was discounting the card (or providing an aspect) still counts: it is determined
 * at step 3 of Play a Card, which is where Exploit is used.
 */
export function exploitCost(state: GameState, choice: Extract<PendingChoice, { kind: 'exploit' }>): number {
  const card = state.cards[choice.cardId]
  if (!card) return 0
  return Math.max(0, effectiveCost(state, choice.controller, card) - choice.picks.length * choice.discount)
}

/**
 * Whether an `exploit` step could finish now: what is left can be paid once its picks are gone. A
 * step that takes Credit tokens or paying units is the paying step for its card, so only ready
 * resources are left to it; any other leaves the rest to the door, where those can still pay.
 */
export function exploitAffordable(state: GameState, choice: Extract<PendingChoice, { kind: 'exploit' }>): boolean {
  const has = choice.credit || choice.droids ? readyResourceCount(state.players[choice.controller]) : payable(state, choice.controller)
  return exploitCost(state, choice) <= has - (choice.resources ? choice.picks.length : 0)
}

/**
 * Hand units `owner` can afford to play via an ability: each unit card whose effective cost
 * (plus `costDelta`, floored at 0) fits the ready resources left after `extraResourceCost` (the
 * ability's own C=… cost). Used both to gate the ability (`usable`) and to build the play choice.
 */
/** Distinct names of playable cards in the game (either deck) — the nameable set for Ryder Azadi. */
export function nameableCardNames(state: GameState): string[] {
  const names = new Set<string>()
  for (const card of Object.values(state.cards)) {
    if (card && (card.type === 'unit' || card.type === 'event' || card.type === 'upgrade')) names.add(card.name)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

/**
 * Traits that can be named (The First Legion). Every Trait printed on a card in this game, which is
 * the same reach `nameableCardNames` has: naming is a free choice in the rules, and the two decks are
 * the only Traits that can matter. Case is the card data's own, de-duplicated case-insensitively.
 */
export function nameableTraits(state: GameState): string[] {
  const seen = new Map<string, string>()
  for (const card of Object.values(state.cards)) {
    for (const trait of card?.traits ?? []) if (!seen.has(trait.toLowerCase())) seen.set(trait.toLowerCase(), trait)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

/** Card names the opponent has forbidden us from playing via a Ryder Azadi they control. */
export function namedByOpponent(state: GameState, playerId: PlayerId): Set<string> {
  // A name carrying a surcharge (Qi'ra) makes the card dearer rather than unplayable, so it is
  // deliberately absent from this set — `effectiveCost` charges for it instead.
  // Transmission Jamming's names bind both players, so they are included whoever asks.
  return new Set([...state.players[opponentOf(playerId)].units.flatMap(u =>
    (u.namedCard && u.namedCardSurcharge === undefined ? [u.namedCard] : [])), ...(state.bannedNames ?? [])])
}

/** Whether `playerId` can't play events for this phase (Trade Route Taxation). */
export function eventsBannedFor(state: GameState, playerId: PlayerId): boolean {
  return (state.eventsBanned ?? []).includes(playerId)
}

/** What `owner` pays for a hand unit an ability plays at `costDelta` off (or on) its price. */
export function handUnitCost(state: GameState, owner: PlayerId, card: EngineCard, costDelta: number): number {
  return Math.max(0, effectiveCost(state, owner, card) + costDelta)
}

export function affordableHandUnits(state: GameState, owner: PlayerId, extraResourceCost: number, costDelta: number): HandCardRef[] {
  const p = state.players[owner]
  const budget = payable(state, owner) - extraResourceCost
  const out: HandCardRef[] = []
  p.hand.forEach((cardId, handIndex) => {
    const card = state.cards[cardId]
    if (card?.type !== 'unit') return
    if (handUnitCost(state, owner, card, costDelta) <= budget) out.push({ handIndex, cardId })
  })
  return out
}

/**
 * Whether a unit a `playUnitFromHand` choice listed can still be played: its hand slot still holds
 * it, and its controller can still pay for it. Asked when the choice is answered rather than trusted
 * from the raise, since another of their choices can be answered first and spend resources.
 */
function handUnitStillPlayable(state: GameState, owner: PlayerId, ref: HandCardRef, costDelta: number): boolean {
  const card = state.cards[ref.cardId]
  if (card?.type !== 'unit' || state.players[owner].hand[ref.handIndex] !== ref.cardId) return false
  return canPay(state, owner, handUnitCost(state, owner, card, costDelta))
}

/**
 * The card ids a `playCardFrom` zone holds, in the order its refs index. `handOrResources` is one
 * zone for one play out of either ("a card named It's Worse from your hand or resources"), the hand
 * first and the resource zone after it, so an index past the hand names a resource.
 */
export function zoneCards(state: GameState, controller: PlayerId, zone: PlayFromZone): string[] {
  const p = state.players[controller]
  const theirs = state.players[opponentOf(controller)]
  switch (zone) {
    case 'hand': return p.hand
    case 'resources': return p.resources.map(r => r.cardId)
    case 'opponentResources': return theirs.resources.map(r => r.cardId)
    case 'deckTop': return p.deck.slice(0, 1)
    case 'opponentDeckTop': return theirs.deck.slice(0, 1)
    case 'handOrResources': return [...p.hand, ...p.resources.map(r => r.cardId)]
    case 'discard': return p.discard
    case 'opponentDiscard': return theirs.discard
    case 'anyDiscard': return [...p.discard, ...theirs.discard]
    case 'handOrDiscard': return [...p.hand, ...p.discard]
    case 'handOrAnyDiscard': return [...p.hand, ...p.discard, ...theirs.discard]
    case 'captured': return capturedUnderFriendly(p.units).map(c => c.cardId)
  }
}

/** Every card held under `units`, unit by unit: the `captured` zone's order. */
function capturedUnderFriendly(units: UnitState[]): CapturedCard[] {
  return units.flatMap(u => u.captured ?? [])
}

/** Whose zone holds the card at `index` of `zone`: the player playing it, or the opponent. */
export function zoneHolder(state: GameState, controller: PlayerId, zone: PlayFromZone, index: number): PlayerId {
  if (zone === 'opponentResources' || zone === 'opponentDeckTop' || zone === 'opponentDiscard') return opponentOf(controller)
  if (zone === 'anyDiscard') return index < state.players[controller].discard.length ? controller : opponentOf(controller)
  if (zone === 'handOrAnyDiscard') {
    const own = state.players[controller]
    return index < own.hand.length + own.discard.length ? controller : opponentOf(controller)
  }
  return controller
}

/**
 * Who OWNS the card at `index` of `zone`, which is not always the player playing it: a card played
 * out of somebody else's discard pile or resource zone is still theirs, and goes back to their
 * discard pile when it leaves play (CR 1.5.2). A resource records its owner where that is not the
 * player whose zone holds it (CR 1.7.5).
 */
export function zoneCardOwner(state: GameState, controller: PlayerId, zone: PlayFromZone, index: number): PlayerId {
  if (zone === 'captured') return capturedUnderFriendly(state.players[controller].units)[index]?.owner ?? controller
  const holder = zoneHolder(state, controller, zone, index)
  const p = state.players[holder]
  const resource = zone === 'resources' || zone === 'opponentResources' ? p.resources[index]
    : zone === 'handOrResources' ? p.resources[index - p.hand.length] : undefined
  return resource?.owner ?? holder
}

/**
 * Where a `DiscardPlayGrant`'s card sits, as a zone and an index the play door can use: the pile's
 * owner decides which of the two discard zones it is, relative to the player taking the play.
 * `undefined` when the card has left the pile, which is how a grant goes quietly inert.
 */
export function grantZoneRef(state: GameState, grant: DiscardPlayGrant): { zone: PlayFromZone; ref: PlayFromRef } | undefined {
  const index = state.players[grant.owner].discard.indexOf(grant.cardId)
  if (index === -1) return undefined
  return { zone: grant.owner === grant.player ? 'discard' : 'opponentDiscard', ref: { index, cardId: grant.cardId } }
}

/**
 * The plays `playerId`'s standing discard-pile permissions offer right now: one move per grant, or
 * one per legal host where the granted card is an upgrade and has to be attached to something.
 * Affordability and legality are re-read here rather than trusted from when the grant was made,
 * because a grant outlives the board state that created it.
 */
function discardGrantMoves(state: GameState, playerId: PlayerId, forbiddenNames: Set<string>): Action[] {
  return (state.discardPlayGrants ?? []).flatMap((grant, grantIndex) => {
    const found = grant.player === playerId ? grantZoneRef(state, grant) : undefined
    return found
      ? zonePlayMoves(state, playerId, found.zone, found.ref, grant, forbiddenNames, targetInstanceId => ({ type: 'playFromDiscard', grantIndex, ...(targetInstanceId ? { targetInstanceId } : {}) }))
      : []
  })
}

/**
 * The "Action:" abilities on cards in `playerId`'s own discard pile (`CardDefinition.discardAction`),
 * each of which plays its card out of the pile at its full cost: one move per distinct card, since two
 * copies are the same play, or one per legal host where it is an upgrade.
 */
function discardActionMoves(state: GameState, playerId: PlayerId, forbiddenNames: Set<string>): Action[] {
  const pile = state.players[playerId].discard
  return pile.flatMap((cardId, discardIndex) => {
    if (pile.indexOf(cardId) !== discardIndex || !getCardDefinition(cardId)?.discardAction?.usable(state, playerId)) return []
    return zonePlayMoves(state, playerId, 'discard', { index: discardIndex, cardId }, {}, forbiddenNames, targetInstanceId => ({ type: 'useDiscardAction', discardIndex, ...(targetInstanceId ? { targetInstanceId } : {}) }))
  })
}

/**
 * The moves that play the card at `ref` out of `zone` on `terms`, outside a pending choice: one, or one
 * per legal host where the card is an upgrade that has to be attached to something. Affordability and
 * legality are read now, from the board as it is.
 */
function zonePlayMoves(state: GameState, playerId: PlayerId, zone: PlayFromZone, ref: PlayFromRef, terms: PlayFromTerms, forbiddenNames: Set<string>, move: (targetInstanceId?: string) => Action): Action[] {
  const card = state.cards[ref.cardId]
  if (!card || forbiddenNames.has(card.name)) return []
  if (card.type === 'upgrade' && !isFortify(card)) return validPlayTargets(state, playerId, zone, ref.index, ref.cardId, terms).map(id => move(id))
  return canPlayFrom(state, playerId, zone, ref, terms) ? [move()] : []
}

/** One Smuggle a resource has: its own printed bracket, or one it gains (`granted`, Tech). */
export interface SmuggleTerm {
  cost: number
  aspects: string[]
  /** An additional cost printed after the resources (First Light), as raw text: see `smuggleCostUnits`. */
  extra?: string
  granted?: boolean
}

/**
 * Every Smuggle the resource `cardId` has while `controller` controls it. CR 14.b makes each an
 * independent ability, so a card that prints one and gains another may be played using either: its
 * own bracket (parsed in cardDb.ts), and the one a friendly Tech gives every resource, at the card's
 * cost plus 2 and its own aspect icons. A gained one identical to the printed one is the same play,
 * so it is left out. Smuggle is a keyword ability, gone from a card that has lost its abilities
 * (Galen Erso).
 */
export function smuggleTerms(state: GameState, controller: PlayerId, cardId: string): SmuggleTerm[] {
  const card = state.cards[cardId]
  if (!card || cardAbilitiesBlanked(state, card.id, controller)) return []
  const terms: SmuggleTerm[] = card.smuggle ? [card.smuggle] : []
  const granted = state.players[controller].units.some(u => abilityCardIds(state, u).some(id => getCardDefinition(id)?.grantsResourceSmuggle))
  if (granted) {
    const gained: SmuggleTerm = { cost: card.cost + 2, aspects: card.aspects, granted: true }
    const same = terms.some(t => t.extra === undefined && t.cost === gained.cost && t.aspects.join() === gained.aspects.join())
    if (!same) terms.push(gained)
  }
  return terms
}

/**
 * The friendly units a Smuggle's additional cost could be paid with ("deal 4 damage to a friendly
 * unit", First Light): `undefined` when the bracket has no additional cost, and empty when it cannot
 * be paid, which is also the answer for an additional cost no card definition resolves.
 */
export function smuggleCostUnits(state: GameState, controller: PlayerId, cardId: string, term: SmuggleTerm): string[] | undefined {
  if (term.extra === undefined) return undefined
  if (!getCardDefinition(cardId)?.smuggleDamagesFriendly) return []
  return state.players[controller].units.map(u => u.instanceId)
}

/**
 * Smuggle (CR 14): the plays `playerId`'s own resource zone offers right now, one per Smuggle a card
 * has (`smuggleTerms`) whose cost the zone can afford, times one per legal host where it is an
 * upgrade, times one per friendly unit an additional cost could land on. Unlike a `DiscardPlayGrant`,
 * there is nothing standing to look up: each card's terms are read fresh here.
 *
 * `costDelta` and `choiceId` are for an ability that makes the play ("Play a card using Smuggle. It
 * costs 2 less", Lando Calrissian): the same moves, cheaper, each answering that ability's choice.
 */
export function smuggleMoves(state: GameState, playerId: PlayerId, forbiddenNames: Set<string>, costDelta = 0, choiceId?: string): Action[] {
  const moves: Action[] = []
  state.players[playerId].resources.forEach((resource, resourceIndex) => {
    const card = state.cards[resource.cardId]
    if (!card || forbiddenNames.has(card.name)) return
    for (const term of smuggleTerms(state, playerId, card.id)) {
      const payers = smuggleCostUnits(state, playerId, card.id, term)
      if (payers?.length === 0) continue
      const terms: PlayFromTerms = { altCost: term, ...(costDelta !== 0 ? { costDelta } : {}) }
      const hosts: (string | undefined)[] = card.type === 'upgrade' && !isFortify(card)
        ? validPlayTargets(state, playerId, 'resources', resourceIndex, card.id, terms)
        : canPlayFrom(state, playerId, 'resources', { index: resourceIndex, cardId: card.id }, terms) ? [undefined] : []
      for (const host of hosts) {
        for (const payer of payers ?? [undefined]) {
          moves.push({
            type: 'smuggle', resourceIndex,
            ...(host !== undefined ? { targetInstanceId: host } : {}),
            ...(term.granted ? { granted: true } : {}),
            ...(payer !== undefined ? { costUnitId: payer } : {}),
            ...(choiceId !== undefined ? { choiceId } : {}),
          })
        }
      }
    }
  })
  return moves
}

/**
 * The payer's own resource this play will vacate, if any. That resource is still in the zone while
 * the cost is paid (CR 6.2.f), and exhausting it is free for its controller because it is leaving,
 * so it is what `payCost` should take first.
 */
export function selfPayingResource(state: GameState, controller: PlayerId, zone: PlayFromZone, index: number): number[] {
  if (zone === 'resources') return [index]
  if (zone !== 'handOrResources') return []
  const handSize = state.players[controller].hand.length
  return index >= handSize ? [index - handSize] : []
}

/** The cost terms a play out of a zone carries, shared by the choice, its attach step and the AI. */
export interface PlayFromTerms {
  free?: boolean
  costDelta?: number
  /**
   * A card with this printed trait takes this delta in place of `costDelta`, so one play can price
   * its candidates differently (Palpatine's Return: "It costs 6 less. If it's a Force unit, it costs
   * 8 less instead.").
   */
  traitCostDelta?: { trait: string; costDelta: number }
  waive?: AspectWaiver
  /** Smuggle: `card.smuggle`, the card's own alternate cost and aspect list, in place of its printed ones. */
  altCost?: { cost: number; aspects: string[] }
  /** Play a Pilot as an upgrade, for its Piloting bracket, onto a friendly Vehicle with room (Wedge Antilles). */
  piloting?: boolean
  /** This play is using Plot, so a "next card you play using Plot" discount applies (Chancellor Palpatine). */
  plot?: boolean
}

/**
 * What `controller` pays to play `card` under these terms. A free play bypasses the cost and every
 * modifier, the aspect penalty included (CR 8.5); otherwise the delta is applied to the card's
 * effective cost and the total floored at 0 (CR 6.2.3.b).
 */
export function playFromCost(state: GameState, controller: PlayerId, card: EngineCard, terms: PlayFromTerms, target?: UnitState): number {
  if (terms.free) return 0
  const plotDelta = terms.plot ? plotCostDelta(state, controller) : 0
  const byTrait = terms.traitCostDelta
  // The trait the card has now, for the player playing it: one given by another card counts.
  const delta = byTrait && cardHasTrait(state, card.id, byTrait.trait, controller)
    ? byTrait.costDelta : terms.costDelta ?? 0
  return Math.max(0, effectiveCost(state, controller, card, target, terms.waive, terms.piloting ? card.piloting : terms.altCost) + delta + plotDelta)
}

/**
 * What `controller` has to pay a play out of `zone` with.
 *
 * **A card played out of its controller's own resource zone counts towards its own cost.** CR 6.2.f
 * orders the steps "Pay cost(s)" then "Put card into play", so the card is still a resource while
 * the cost is paid, and CR 14.e says so outright for Smuggle. `payCost`'s `prefer` then exhausts
 * that card before any other, which is free for the player because it is leaving the zone anyway.
 */
export function playFromBudget(state: GameState, controller: PlayerId, extraCost = 0): number {
  return payable(state, controller) - extraCost
}

/**
 * Units the upgrade at `index` of `zone` could attach to: those of `targetUnits` (every unit in play
 * when the card names none) that pass its attach restriction and whose resulting cost is affordable.
 */
export function validPlayTargets(state: GameState, controller: PlayerId, zone: PlayFromZone, index: number, cardId: string, terms: PlayFromTerms, targetUnits?: string[], extraCost = 0): string[] {
  const card = state.cards[cardId]
  if (zoneCards(state, controller, zone)[index] !== cardId || !card) return []
  const budget = playFromBudget(state, controller, extraCost)
  if (terms.piloting) {
    if (!card.piloting) return []
    return state.players[controller].units
      .filter(u => (targetUnits ?? [u.instanceId]).includes(u.instanceId) && canTakePilot(state, u, cardId) && playFromCost(state, controller, card, terms, u) <= budget)
      .map(u => u.instanceId)
  }
  if (card.type !== 'upgrade') return []
  const restriction = getCardDefinition(cardId)?.attachRestriction
  const inPlay = [...state.players.player.units, ...state.players.opponent.units]
  const ids = targetUnits ?? inPlay.map(u => u.instanceId)
  return ids.filter(id => {
    const tu = inPlay.find(u => u.instanceId === id)
    if (!tu || (restriction && !restriction(state, tu, controller))) return false
    return playFromCost(state, controller, card, terms, tu) <= budget
  })
}

/**
 * Whether the candidate at `ref` can still be played: the zone holds it, and it is affordable. A
 * Fortify upgrade attaches to the base and so needs no host; any other upgrade needs one.
 */
export function canPlayFrom(state: GameState, controller: PlayerId, zone: PlayFromZone, ref: PlayFromRef, terms: PlayFromTerms, targetUnits?: string[], extraCost = 0): boolean {
  const card = state.cards[ref.cardId]
  if (!card || zoneCards(state, controller, zone)[ref.index] !== ref.cardId) return false
  if (getCardDefinition(card.id)?.playableOnlyIf?.(state, controller) === false) return false
  if (terms.piloting || (card.type === 'upgrade' && !isFortify(card))) return validPlayTargets(state, controller, zone, ref.index, ref.cardId, terms, targetUnits, extraCost).length > 0
  return playFromCost(state, controller, card, terms) <= playFromBudget(state, controller, extraCost)
}

/**
 * The cards of `zone` `controller` could play under these terms, `test` narrowing what is eligible.
 * `extraCost` is the raising ability's own cost, which is paid before the play: it is set while
 * asking whether that ability is usable, and is 0 by the time the choice it raises is answered.
 */
export function playFromCandidates(state: GameState, controller: PlayerId, zone: PlayFromZone, terms: PlayFromTerms, test?: (c: EngineCard | undefined) => boolean, targetUnits?: string[], extraCost = 0): PlayFromRef[] {
  return zoneCards(state, controller, zone).flatMap((cardId, index) => {
    if (test && !test(state.cards[cardId])) return []
    const ref = { index, cardId }
    return canPlayFrom(state, controller, zone, ref, terms, targetUnits, extraCost) ? [ref] : []
  })
}

/**
 * Legal move generator — every action the active player may take.
 * The single source of truth for legality: the resolver applies actions
 * produced here without re-validating game rules.
 */
export function legalMoves(state: GameState): Action[] {
  if (state.winner !== null) return []
  // An offer to concede is answered before anything else. Conceding itself is never listed: it is a
  // player's button and a driver's policy, and no search should weigh giving up as a move.
  if (state.concessionOffer !== undefined) return [{ type: 'acceptConcession' }, { type: 'declineConcession' }]

  switch (state.phase) {
    case 'setup':
      return setupMoves(state)
    case 'action':
      return actionPhaseMoves(state)
    case 'regroup':
      return regroupPhaseMoves(state)
  }
}

function setupMoves(state: GameState): Action[] {
  // CR 5.2.1e: first, each player decides whether to take their one mulligan.
  if (state.setupStage === 'mulligan') {
    // "You can't take a mulligan" (Nabat Village).
    if (getCardDefinition(state.players[state.activePlayer].base.cardId)?.baseAbilities?.noMulligan) return [{ type: 'keepHand' }]
    return [{ type: 'mulligan' }, { type: 'keepHand' }]
  }
  // CR 5.2.1f: then each player resources two cards, one pick at a time.
  return state.players[state.activePlayer].hand.map(
    (_, handIndex): Action => ({ type: 'setupResource', handIndex }),
  )
}

function actionPhaseMoves(state: GameState): Action[] {
  // A pending choice (Ambush/Support/pay-or-exhaust …) overrides the normal moves.
  if (hasPendingChoices(state)) return choiceMoves(state)

  const moves: Action[] = []
  const playerId = state.activePlayer
  const p = state.players[playerId]
  const enemy = state.players[opponentOf(playerId)]

  // "Its controller's next action this phase must be an attack action with that unit, if able. It must
  // attack a unit, if able" (Give In to Your Anger). Unable, the action is free.
  const forced = state.phaseEvents?.forcedAttack
  if (forced?.player === playerId) {
    const bound = p.units.find(u => u.instanceId === forced.instanceId)
    const attacks = bound && !bound.exhausted ? attackMoves(state, bound) : []
    const onUnits = attacks.filter(m => m.type === 'attack' && m.target.kind === 'unit')
    if (attacks.length > 0) return onUnits.length > 0 ? onUnits : attacks
  }

  // A Ryder Azadi the opponent controls forbids us from playing cards with the named names.
  const forbiddenNames = namedByOpponent(state, playerId)

  // Play a unit or an event from hand. Upgrades need a target, so they have their own pass below.
  p.hand.forEach((cardId, handIndex) => {
    const card = state.cards[cardId]
    if (!card || (card.type !== 'unit' && card.type !== 'event')) return
    if (forbiddenNames.has(card.name)) return
    if (getCardDefinition(cardId)?.cannotPlayFromHand) return
    if (getCardDefinition(cardId)?.playableOnlyIf?.(state, playerId) === false) return
    if (card.type === 'event' && eventsBannedFor(state, playerId)) return
    if (!canAffordFromHand(state, playerId, card) && discardForCostIndices(state, playerId, handIndex).length === 0) return
    moves.push(card.type === 'unit' ? { type: 'playUnit', handIndex } : { type: 'playEvent', handIndex })
  })

  // "For this phase, you may play that card from <a> discard pile": a standing permission, taken
  // here among the normal plays rather than answered as a choice. See `DiscardPlayGrant`.
  moves.push(...discardGrantMoves(state, playerId, forbiddenNames))
  // "Action: … play this card from your discard pile": a card's own ability, offered from the pile.
  moves.push(...discardActionMoves(state, playerId, forbiddenNames))

  // Smuggle: a resource carrying the keyword may be played for its own smuggle cost.
  moves.push(...smuggleMoves(state, playerId, forbiddenNames))

  // Play an Upgrade — attach to any unit in play (either player's) by default; a
  // card's attachRestriction narrows that, and its cost may depend on the target
  //.
  const allUnits = [...p.units, ...enemy.units]
  p.hand.forEach((cardId, handIndex) => {
    const card = state.cards[cardId]
    if (!card || card.type !== 'upgrade') return
    if (forbiddenNames.has(card.name)) return
    // Fortify: "Attach this to your base, not a unit." Its one target is fixed, so it names none.
    if (isFortify(card)) {
      if (canPay(state, playerId, effectiveCost(state, playerId, card))) moves.push({ type: 'playBaseUpgrade', handIndex })
      return
    }
    const restriction = getCardDefinition(card.id)?.attachRestriction
    for (const target of allUnits) {
      if (restriction && !restriction(state, target, playerId)) continue
      if (!canPay(state, playerId, effectiveCost(state, playerId, card, target))) continue
      moves.push({ type: 'playUpgrade', handIndex, targetInstanceId: target.instanceId })
    }
  })

  // Piloting: a Pilot unit may instead be played as an upgrade on a friendly Vehicle without a Pilot,
  // for its own bracket's cost and aspects.
  p.hand.forEach((cardId, handIndex) => {
    const card = state.cards[cardId]
    if (!card?.piloting || forbiddenNames.has(card.name)) return
    for (const target of p.units) {
      if (!canTakePilot(state, target, card.id)) continue
      if (!canPay(state, playerId, effectiveCost(state, playerId, card, target, undefined, card.piloting))) continue
      moves.push({ type: 'playUpgrade', handIndex, targetInstanceId: target.instanceId, piloting: true })
    }
  })

  // Attack With a Unit — ready units; targets are enemy units in the same
  // arena, or the enemy base (CR 1.15.3, 3.2.3). Sentinel forces the attack
  // onto a Sentinel unit in that arena — even the base is off-limits — unless
  // the attacker has Saboteur (CR 6.3.2b).
  for (const unit of p.units) {
    if (!unit.exhausted) moves.push(...attackMoves(state, unit))
  }

  // Deploy Leader: the epic action, gated by `leaderCanDeploy`.
  const leaderCard = state.cards[p.leader.cardId]
  if (leaderCard && leaderCanDeploy(state, playerId)) {
    moves.push({ type: 'deployLeader' })
    // A leader whose deployed side is a Pilot may deploy as an upgrade instead, on a friendly Vehicle
    // with room for a Pilot. Its printed upgrade +X/+Y is what marks it as one.
    if (leaderCard.upgradePower !== undefined) {
      for (const host of p.units) {
        if (canTakePilot(state, host, leaderCard.id)) moves.push({ type: 'deployLeader', targetInstanceId: host.instanceId })
      }
    }
  }

  // Use a unit's activated "Action:" ability — e.g. Improvised Identity. Each
  // is addressed by its source card + index; once-per-round ones drop once used.
  // An enemy unit's ability is offered only where any player may use it.
  for (const u of allUnits) {
    const theirs = enemy.units.includes(u)
    for (const { cardId, index, ability } of unitActionAbilities(state, u)) {
      if (theirs && !ability.anyPlayer) continue
      if (ability.oncePerRound && u.usedAbilities?.includes(actionAbilityKey(cardId, index))) continue
      if (ability.exhaustCost && u.exhausted) continue // "[Exhaust]" — the unit must be ready to pay it
      if (ability.useForceCost && !hasForceToken(state, playerId)) continue // "[use the Force]" (#462)
      // A unit does not pay for its own action by being exhausted as a resource.
      if (!canPay(state, playerId, ability.cost ?? 0, u.instanceId)) continue
      if (ability.usable && !ability.usable(state, u)) continue
      moves.push({ type: 'useAbility', instanceId: u.instanceId, cardId, index })
    }
  }

  // Use an undeployed leader's activated "Action:" ability. A targeted ability
  // yields one move per valid target (none = not usable); a target-less one is gated by
  // `usable` and affordability.
  // Not while it has lost its abilities (Brain Invaders); its epic action, above, is not one of these.
  if (!p.leader.deployed && !p.leader.exhausted && !leaderAbilitiesBlanked(state, playerId)) {
    leaderActions(p.leader.cardId).forEach((ability, index) => {
      if (ability.useForceCost && !hasForceToken(state, playerId)) return // "[use the Force]" (#462)
      if (!canPay(state, playerId, ability.cost ?? 0)) return
      if (ability.targets) {
        for (const targetInstanceId of ability.targets(state, playerId)) {
          moves.push({ type: 'useLeaderAbility', index, targetInstanceId })
        }
      } else if (!ability.usable || ability.usable(state, playerId)) {
        moves.push({ type: 'useLeaderAbility', index })
      }
    })
  }

  // Use your base's "Epic Action" — once each game, and only while its own gate holds, so the
  // one use is never spent on nothing.
  const baseAction = baseEpicAction(p.base.cardId)
  if (baseAction && !p.base.epicActionUsed && (baseAction.usable?.(state, playerId) ?? true)) {
    moves.push({ type: 'useBaseAbility' })
  }
  // The "Action:" abilities the base has from its upgrades.
  for (const { cardId, index } of usableBaseActions(state, playerId)) moves.push({ type: 'useBaseAbility', cardId, index })

  // Take the Initiative — once per round across both players (CR 1.15.5a).
  if (state.initiativeTakenBy === null) {
    moves.push({ type: 'takeInitiative' })
  }

  moves.push({ type: 'pass' })
  return moves
}

/**
 * Moves while choices are pending. The active player resolves their own
 * simultaneous choices in any order (each is addressable by id, honouring active-player
 * trigger ordering). Ambush: the played unit may attack an enemy unit (the base only by `ambushAttacksBases`).
 * Support: any OTHER ready unit may attack (unit or base), gaining the support unit's
 * keywords. Pay-or-exhaust (The Conflict Within): pay if affordable, or decline. Any
 * choice can be skipped.
 */
function choiceMoves(state: GameState): Action[] {
  const p = state.players[state.activePlayer]
  const moves: Action[] = []

  // An outstanding "who resolves first" gates the whole queue (CR 7.6.10). Offering anything alongside
  // it would let the player settle the order by accident, by answering one of their own triggers and
  // thereby choosing themselves without being asked.
  // A paying step gates it the same way, and comes first: it stands in front of an action that has
  // not happened yet, and that action may be the answer to one of the other choices. A unique rule
  // defeat comes next: nothing else is answered while a player controls two copies of one title.
  const queued = state.pendingChoices ?? []
  const mine = (c: PendingChoice) => c.controller === state.activePlayer
  const gate = queued.find(c => c.kind === 'payWith' && mine(c)) ?? queued.find(c => isUniqueDefeat(c) && mine(c)) ?? queued.find(c =>
    (c.kind === 'chooseTriggerOrder' || c.kind === 'chooseNextTrigger') && mine(c))
  const queue = gate ? [gate] : (state.pendingChoices ?? [])

  for (const choice of queue) {
    if (choice.controller !== state.activePlayer) continue
    switch (choice.kind) {
      case 'ambush': {
        const unit = p.units.find(u => u.instanceId === choice.unitId)
        // Only a ready unit can attack: it may have been exhausted (e.g. by another granted attack)
        // before this ambush was answered, matching the guards on mayAttack / mayAttackAnyUnit / support.
        // Ambush reads "attack an enemy unit", so the base is on offer only where a card allows it.
        if (unit && !unit.exhausted) moves.push(...attackMoves(state, unit, { choiceId: choice.id, includeBase: ambushAttacksBases(state, choice.controller) }))
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'support': {
        // The chosen attacker gains the Support source's full abilities for the attack, so
        // its granted keywords (Saboteur, Sentinel-ignoring…) shape the legal targets here too.
        const grantCardId = p.units.find(u => u.instanceId === choice.unitId)?.cardId
        for (const candidate of p.units) {
          if (candidate.exhausted || candidate.instanceId === choice.unitId) continue
          moves.push(...attackMoves(state, candidate, { choiceId: choice.id, grantCardId }))
        }
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'payOrExhaust': {
        if (canPay(state, choice.controller, choice.cost)) moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayPlayTopFree': {
        // The card is always revealed (a "look at"); it can only be PLAYED free if it costs
        // ≤ 2. A unit/event needs no target; an upgrade offers one accept per valid attach
        // target (like playUpgrade).
        const top = state.cards[choice.cardId]
        if (top && top.cost <= 2) {
          if (top.type === 'upgrade') {
            const restriction = getCardDefinition(top.id)?.attachRestriction
            for (const t of [...state.players.player.units, ...state.players.opponent.units]) {
              if (restriction && !restriction(state, t, choice.controller)) continue
              moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: t.instanceId })
            }
          } else {
            moves.push({ type: 'acceptChoice', choiceId: choice.id })
          }
        }
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayDamageExhaust': {
        // DDC Defender: pick any unit in this unit's arena to deal 1 + exhaust, or decline.
        for (const t of [...state.players.player.units, ...state.players.opponent.units]) {
          if (t.arena === choice.arena) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: t.instanceId })
        }
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'search': {
        // Improvised Identity: pick which revealed ground unit to discard. Mandatory while one is
        // present; with none, the reveal is shown anyway (#413) and the only move is to acknowledge
        // it. Gating the skip on emptiness is what keeps "mandatory when there IS a pick" true.
        const before = moves.length
        choice.revealed.forEach((cid, i) => {
          const c = state.cards[cid]
          if (c?.type === 'unit' && c.arena === 'ground') moves.push({ type: 'acceptChoice', choiceId: choice.id, deckIndex: i })
        })
        if (moves.length === before) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayAdvantageEach':
      case 'mayGiveAdvantage':
      case 'mayExhaustLeaderGiveAdvantage':
      case 'mayExhaustLeaderExhaustUnit':
      case 'multiPick': {
        // Optional targeted effects: pick an eligible target, or decline / finish. Every multiPick card
        // reads "up to" or "any number", so stopping at zero picks is legal.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayLastingBuff':
      case 'mayExhaustUnit': {
        // Shared by "may" cards and cards that print none (Display of Strength, Evasive Maneuver), so
        // the card says which: a decline only when `optional`.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayDamage':
      case 'mayGiveTokens': {
        // Targeted damage / token grant: a decline is offered unless the effect is
        // mandatory (`optional: false`, e.g. Snub Fighter Squadron's "Deal 1 to a space unit").
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (choice.optional !== false) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'chooseTriggerOrder': {
        // Exactly two answers and no decline: someone has to go first (CR 7.6.10).
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 0 }) // us first
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 1 }) // them first
        break
      }
      case 'chooseNextTrigger': {
        // One move per owed ability of our own, no decline: they all resolve, the order is the choice.
        choice.candidates.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        break
      }
      case 'chooseOne': {
        // Choose-one/modal: one move per option, no decline (mandatory).
        choice.options.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        break
      }
      case 'selectUpgradeToDefeat': {
        // Vane: pick a candidate upgrade to defeat; Cancel only on the optional (deployed) form.
        choice.candidates.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectFromDiscard': {
        // Moff Gideon: pick a candidate discard card to return, or decline (optional).
        choice.candidates.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectDamageTarget':
      case 'selectHealTarget': {
        // Deal/heal N to a chosen unit or base — mandatory unless `optional` (Nebulon-C's "may heal").
        for (const id of choice.unitTargets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        for (const bp of choice.baseTargets) moves.push({ type: 'acceptChoice', choiceId: choice.id, baseTarget: bp })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayExhaustLeaderHealUnit': {
        // Luke front: a yes/no — the healed unit is fixed (the attacker).
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'playUnitFromHand': {
        // Play a chosen hand unit: one move per candidate that can still be paid for, which is read
        // here as it is for `playCardFrom`. Optional for a "may" (Crix Madine). A mandatory play
        // with nothing left to offer lapses, as it does when there is nothing to list at the raise.
        const offered = choice.candidates.filter(ref => handUnitStillPlayable(state, choice.controller, ref, choice.costDelta))
        for (const { handIndex } of offered) moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex })
        if (choice.optional || offered.length === 0) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectUnitToExhaust': {
        // Fennec's "exhaust a friendly unit" additional cost — pick one. Mandatory.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        break
      }
      case 'payWith': {
        // Done first, once ready resources cover what the picks leave. Then Pay, one move for each
        // number of Credit tokens that finishes it (they are fungible, so the count is all there is to
        // choose), and one for each paying unit, which is exhausted an answer at a time.
        if (payWithAffordable(state, choice)) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        const { min, max } = payWithCreditRange(state, choice)
        for (let credits = Math.max(1, min); credits <= max; credits++) moves.push({ type: 'acceptChoice', choiceId: choice.id, credits })
        if (choice.credits + choice.units.length < choice.cost) {
          for (const id of payWithUnits(state, choice)) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        }
        break
      }
      case 'exploit': {
        // Done first, then each friendly unit not yet chosen. Done only once the rest is affordable, so
        // a play that needs its discount cannot be stranded half paid.
        if (exploitAffordable(state, choice)) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        if (choice.fromDiscard) {
          // Vernestra Rwoh: a place in the discard pile, so two copies of one card are two picks.
          for (const i of discardUnitPicks(state, choice.controller, choice.maxCost ?? 0)) {
            if (!choice.picks.includes(String(i))) moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i })
          }
          break
        }
        if (choice.resources) {
          // Any card in the zone may be one of the ready ones (CR 1.7.4); `limit` caps how many.
          state.players[choice.controller].resources.forEach((_, i) => {
            if (!choice.picks.includes(String(i))) moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i })
          })
          break
        }
        if (choice.credit) {
          // Credit tokens are fungible, so picks are read by ordinal position, same as `resources`.
          for (let i = 0; i < friendlyCreditTokens(state, choice.controller); i++) {
            if (!choice.picks.includes(String(i))) moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i })
          }
          break
        }
        if (choice.droids) {
          for (const id of unitCostPayers(state, choice.controller)) {
            if (!choice.picks.includes(id)) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
          }
          break
        }
        for (const u of state.players[choice.controller].units) {
          if (!choice.picks.includes(u.instanceId)) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: u.instanceId })
        }
        break
      }
      case 'playUsingSmuggle': {
        // "Play a card using Smuggle. It costs 2 less" (Lando Calrissian): the standing Smuggle moves,
        // cheaper, each answering this choice. The ability is only usable with one on offer, so the
        // decline is there only for a board that has changed since.
        const offered = smuggleMoves(state, choice.controller, namedByOpponent(state, choice.controller), choice.costDelta, choice.id)
        moves.push(...offered)
        if (offered.length === 0) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'playCardFrom': {
        // Pick a card to play out of the zone. Affordability is re-read here rather than trusted
        // from the raise: a card's own When Played can spend resources before the re-offer of a
        // "one at a time", and the host an upgrade needs can leave play in between.
        const before = moves.length
        choice.candidates.forEach((ref, i) => {
          if (canPlayFrom(state, choice.controller, choice.zone, ref, choice, choice.targetUnits)) {
            moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i })
          }
        })
        // A mandatory play is declined once nothing it names can be played: another play answered
        // first can take its card (two Plot offers naming one card) or spend what it needed, and a
        // play that cannot happen does nothing rather than leaving the player without a move.
        if (choice.optional || moves.length === before) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'attachPlayedCard': {
        // Attach the upgrade picked above to a valid unit. Mandatory.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        break
      }
      case 'mayResourceFromHand': {
        // "You may resource a card from your hand": any card, or decline.
        p.hand.forEach((_, handIndex) => moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex }))
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayExhaustLeaderForAdvantage': {
        // Greef Karga front: a yes/no — the target unit is fixed.
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayPayToDraw': {
        // Mandalorian: a yes/no — accept only if the cost is affordable.
        if (canPay(state, choice.controller, choice.cost)) moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectDiscard': {
        // Mos Espa Watermonger: discard a card from hand — any hand card is eligible.
        p.hand.forEach((_, handIndex) => moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex }))
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'discardOrDamage': {
        // Syril Karn: discard a card from hand to prevent the damage, or decline and take it. An
        // empty hand leaves only the decline, matching "unless" with nothing to pay it with.
        p.hand.forEach((_, handIndex) => moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex }))
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'distributeDamage': {
        // Ninth Sister: allocate a point to any eligible unit, or stop (Done). Emperor Palpatine's
        // enemy-only form must deal all of it.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (!choice.enemiesOf) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'distributeHealing': {
        // Redemption: one point to a damaged unit or base at a time, or Done.
        for (const id of choice.unitTargets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        for (const b of choice.baseTargets) moves.push({ type: 'acceptChoice', choiceId: choice.id, baseTarget: b })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'distributeIndirectDamage': {
        // The receiving player must assign the whole amount (CR: nobody may decline to absorb indirect
        // damage), so — unlike `distributeHealing` — there is never a Done here while `remaining` > 0.
        // The base is always a legal target (it can never leave play), so the choice can never strand
        // even once every eligible unit is defeated.
        for (const id of choice.unitTargets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        moves.push({ type: 'acceptChoice', choiceId: choice.id, baseTarget: choice.targetPlayer })
        break
      }
      case 'distributeTokens': {
        // Every token is placed (CR 3.7.2.b) unless the card says otherwise. "Up to" (`upTo`, Elzar Mann)
        // stops at any point. "You may" (`optional`, Helgait) declines only before the first token,
        // because a "may" once taken is resolved as far as possible (CR 8.32.1).
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (choice.upTo || (choice.optional && choice.remaining === choice.total)) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'dealOwnBaseForDiscount': {
        // Enoch: deal one more to your base (up to `max`), or stop (Done).
        if (choice.dealt < choice.max) moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayDoubleTokens':
      case 'maySelfDamageHealBase':
      case 'mayExhaustLeaderBuffSelf': {
        // Leia / Mando's N-1: a yes/no.
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'returnFriendlyUnit': {
        // Return a chosen friendly unit. Purrgil Ultra may; Far Far Away must.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'peekTopDiscard': {
        // Reanimated Night Trooper: look at the top of a chosen deck (with cards), or decline.
        for (const deck of choice.decks) if (state.players[deck].deck.length > 0) moves.push({ type: 'acceptChoice', choiceId: choice.id, baseTarget: deck })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayDiscardTop': {
        // Having looked, discard the revealed card or leave it on top.
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'lookAtHand': {
        // Imperial Defector / Remnant Lookouts: view the target's hand. With `mayDiscard`,
        // one accept per card in it; a Done to dismiss unless the card compels the discard.
        // Bodhi Rook takes "a non-unit card", so only those hand indices are offered.
        // Jam Communications takes only an event; Hold For Questioning a card sharing an aspect;
        // Charged with Espionage (disclose, #603) takes only a unit.
        const discardable = state.players[choice.target].hand.flatMap((cardId, handIndex) => {
          const c = state.cards[cardId]
          if (choice.discardFilter === 'nonUnit' && c?.type === 'unit') return []
          if (choice.discardFilter === 'event' && c?.type !== 'event') return []
          if (choice.discardFilter === 'unit' && c?.type !== 'unit') return []
          const aspects = choice.discardAspects
          if (aspects && !(c?.aspects ?? []).some(a => aspects.includes(a.toLowerCase()))) return []
          return [handIndex]
        })
        if (choice.mayDiscard) for (const handIndex of discardable) moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex })
        // Reveal Intentions prints "discards a card", not "may discard". The Done still has to be
        // there when nothing is eligible, or the choice would have no legal move and deadlock — a
        // hand of nothing but units against Bodhi Rook is exactly that.
        if (!choice.mustDiscard || discardable.length === 0) {
          moves.push({ type: 'skipTrigger', choiceId: choice.id })
        }
        break
      }
      case 'lookAtDeckTops':
        // Grand Admiral Thrawn: view-only, so the Done is the whole answer.
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      case 'searchDraw': {
        // Clan Wren Loyalist: draw one of the matching revealed cards. Mandatory while a match
        // exists; with none, the reveal is still shown (#413) and the only move is to acknowledge
        // it, which bottoms them. Without this the choice would have NO legal move and deadlock.
        // "Up to N" (Grand Moff Tarkin) may stop early (CR 8.30.1), so it keeps its Done throughout.
        for (const deckIndex of choice.eligibleIndices) moves.push({ type: 'acceptChoice', choiceId: choice.id, deckIndex })
        if (choice.eligibleIndices.length === 0 || choice.upTo) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayDefeatSelfSearch': {
        // Admiral Ackbar: a yes/no — defeat this unit to search, or decline.
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'variableStrike': {
        // The Cyborg Mech: pick a ground unit to strike. Mandatory.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        break
      }
      case 'healForAdvantage': {
        // Barriss Offee: pick a damaged unit to heal, or decline (optional).
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'nameCard': {
        // Ryder Azadi: name any card. The nameable set is the cards in play (both decks) — the
        // UI filters it by typing; the AI just picks one. Mandatory.
        for (const name of nameableCardNames(state)) moves.push({ type: 'acceptChoice', choiceId: choice.id, cardName: name })
        break
      }
      case 'nameTrait': {
        // The First Legion: name any Trait, from the same set of cards `nameableCardNames` reads.
        for (const trait of nameableTraits(state)) moves.push({ type: 'acceptChoice', choiceId: choice.id, traitName: trait })
        break
      }
      case 'searchPlayFree': {
        // Admiral Ackbar: play one eligible revealed space unit, or stop (Done).
        for (const deckIndex of choice.eligibleIndices) moves.push({ type: 'acceptChoice', choiceId: choice.id, deckIndex })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      // A yes/no with no target to pick: Grogu's triggered deploy, and Cobb Vanth /
      // Gar Saxon.
      case 'chooseDiscardFate': {
        // Trask Walker: bottom-and-heal, or take it to hand. Mandatory.
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 0 })
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 1 })
        break
      }
      case 'selectPair': {
        // Friendly first, then the enemy half. Chimaera may choose; Diplomatic Pageantry must. Nothing
        // happens until both are picked, so an optional pair can still be declined at the second pick.
        const stage = choice.chosenFriendly === undefined ? choice.friendlyTargets : choice.enemyTargets
        for (const id of stage) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'searchPlayUpgrade': {
        // Reforge: take one of the revealed upgrades if it's affordable after the discount, or pass.
        const host = [...state.players.player.units, ...state.players.opponent.units].find(u => u.instanceId === choice.unitId)
        for (const deckIndex of choice.eligibleIndices) {
          const card = state.cards[choice.revealed[deckIndex]]
          if (card && canPay(state, choice.controller, Math.max(0, effectiveCost(state, choice.controller, card, host) - choice.discount))) {
            moves.push({ type: 'acceptChoice', choiceId: choice.id, deckIndex })
          }
        }
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectArenaToGrant': {
        // Treacherous Minefield: ground or space.
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 0 })
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 1 })
        break
      }
      case 'chooseNumber': {
        // Sense Through the Force: name any cost from 0 to `max`.
        // A count of payments is re-priced here: another play answered first can spend what it was
        // raised against (General Grievous's second unit, before Kelnacca's "pay 3" is answered).
        const max = choice.costEach ? Math.min(choice.max, Math.floor(payable(state, choice.controller) / choice.costEach)) : choice.max
        for (let n = 0; n <= max; n++) moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: n })
        break
      }
      case 'chooseMode': {
        // Pick one of the listed modes. "Choose one:" is never optional.
        choice.modes.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        break
      }
      case 'mayPayThen': {
        // A yes/no: accept only while the cost can still be paid — resources, or (#462) the
        // controller's own Force token, which "Use the Force" can never be offered without (CR 8.37.4).
        if (choice.useForce ? hasForceToken(state, choice.controller) : canPay(state, choice.controller, choice.cost)) {
          moves.push({ type: 'acceptChoice', choiceId: choice.id })
        }
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayCollectBounty': {
        // "Collect this Bounty?" (CR 13): a bare yes/no, no target — the reward picks its own.
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectUnitThen':
      case 'selectUnitToReady':
      case 'selectFriendlyUnit':
      case 'selectUnitToSteal':
      case 'selectDistributeSource':
      case 'selectUnitToReturn': {
        // Pick one of the eligible units; a decline only where the card prints "may".
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if ('optional' in choice && choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectCardThen':
        choice.candidates.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      case 'enterAsCopy': {
        // Clone: a unit still in play to copy, or enter as itself.
        const inPlay = new Set([...state.players.player.units, ...state.players.opponent.units].map(u => u.instanceId))
        for (const id of choice.targets) if (inPlay.has(id)) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'choosePlayerThen': {
        // Option 0 is the opponent, option 1 the controller, restricted to `candidates` when given
        // ("defeat a Credit token belonging to any player", #602 — only a player who holds one).
        const cands = choice.candidates ?? [opponentOf(choice.controller), choice.controller]
        if (cands.includes(opponentOf(choice.controller))) moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 0 })
        if (cands.includes(choice.controller)) moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 1 })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'chooseArenaThen':
        // Ground then space. Never optional.
        moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 0 }, { type: 'acceptChoice', choiceId: choice.id, optionIndex: 1 })
        break
      case 'disclose': {
        // Disclose (#603): reveal hand cards one at a time, like `exploit`'s picks, until `need` is
        // covered, then Done (no `handIndex`) to finish. Declining is offered only before any card is
        // revealed — once you've shown something there's no rule to un-show it, and the per-pick
        // completability check below guarantees the requirement can always still be reached.
        const hand = state.players[choice.controller].hand
        const unpicked = hand.map((cardId, i) => ({ cardId, handIndex: i })).filter(h => !choice.picks.includes(h.handIndex))
        const contributed = choice.picks.flatMap(i => state.cards[hand[i]]?.aspects ?? [])
        const remaining = discloseRemaining(choice.need, contributed)
        if (remaining.length === 0) {
          moves.push({ type: 'acceptChoice', choiceId: choice.id })
        } else {
          if (choice.picks.length === 0 && choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
          for (const { cardId, handIndex } of unpicked) {
            const aspects = state.cards[cardId]?.aspects ?? []
            if (!aspects.some(a => remaining.includes(a))) continue
            const afterThis = discloseRemaining(remaining, aspects)
            if (afterThis.length === 0) { moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex }); continue }
            // A pick is only offered while what's LEFT in hand (everything but this pick and the
            // ones already made) could still finish the job — otherwise a greedy early pick could
            // strand the choice with no legal move at all.
            const restPool = unpicked.filter(h => h.handIndex !== handIndex).flatMap(h => state.cards[h.cardId]?.aspects ?? [])
            if (discloseRemaining(afterThis, restPool).length === 0) moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex })
          }
        }
        break
      }
      case 'selectHandCardThen': {
        for (const handIndex of choice.handIndices) moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectUpgradeThen':
      case 'selectUpgradeToReturn': {
        // Jabba may return an upgrade; Full of Surprises must.
        choice.candidates.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayPlayUpgradeFree': {
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayPayExhaustArena': {
        // Jod Na Nawood: ground or space, or decline. Only if the cost is affordable.
        if (canPay(state, choice.controller, choice.cost)) {
          moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 0 })
          moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: 1 })
        }
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'revealUnitFromHand': {
        for (const handIndex of choice.handIndices) moves.push({ type: 'acceptChoice', choiceId: choice.id, handIndex })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'damageAnyBases': {
        // Rancor Keeper: pick a base still to be hit, or stop.
        for (const b of choice.remaining) moves.push({ type: 'acceptChoice', choiceId: choice.id, baseTarget: b })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'mayPreventDamage':
        // Queen Amidala: one accept per unit the price can be paid with.
        if (choice.costTargets) for (const id of choice.costTargets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        else moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      case 'mayDeployLeader':
      case 'maySelfDamageShield':
      case 'mayCapture':
      case 'mayDefeatInstead':
      case 'mayResourceTop':
      case 'mayCreateToken': {
        // Grogu: a yes/no to deploy via the triggered epic action.
        moves.push({ type: 'acceptChoice', choiceId: choice.id })
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectUniqueToDefeat': {
        // Unique rule: pick which duplicate to defeat. Mandatory (must reduce to one).
        choice.candidates.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        break
      }
      case 'selectUniqueUnitToDefeat': {
        // Unique unit rule: pick which duplicate to defeat (a unit on the board, or a Pilot's upgrade
        // copy by index). Mandatory.
        for (const id of choice.candidates) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        choice.upgradeCandidates?.forEach((_, i) => moves.push({ type: 'acceptChoice', choiceId: choice.id, optionIndex: i }))
        break
      }
      case 'mayAttackAnyUnit': {
        // Thrawn front: attack with any ready unit (the Restore grant is applied on resolve). An
        // attack event may narrow the attacker, or let an exhausted one attack.
        for (const u of p.units) {
          if (eligibleAttacker(state, u, choice.attacker, choice.exhausted)) {
            moves.push(...attackMoves(state, u, { choiceId: choice.id, grantCardId: choice.grantCardId }))
          }
        }
        // Only where the card says "may" (Grogu). Enumerating the attacks alone made every one of
        // them compulsory, so taking the initiative forced a swing you might not want (#575).
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'selectUnitToDefeat': {
        // Pick a unit to defeat. Thrawn deployed may; Get Lost and the defeat events must.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        if (choice.optional) moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
      case 'opponentGivesAdvantage': {
        // Sabine front: the opponent picks which of their units gets the Advantage tokens. Mandatory.
        for (const id of choice.targets) moves.push({ type: 'acceptChoice', choiceId: choice.id, targetInstanceId: id })
        break
      }
      case 'mayAttack': {
        // Improvised Identity's optional follow-up attack, with the discarded unit's
        // abilities granted (so granted Saboteur etc. shape the legal targets).
        const u = p.units.find(x => x.instanceId === choice.unitId)
        if (u && !u.exhausted) moves.push(...attackMoves(state, u, { choiceId: choice.id, grantCardId: choice.grantCardId }))
        moves.push({ type: 'skipTrigger', choiceId: choice.id })
        break
      }
    }
  }
  return moves
}

function regroupPhaseMoves(state: GameState): Action[] {
  // A "when the regroup phase starts" ability may raise a choice (Alphabet Squadron U-Wing);
  // it must be answerable here, or the phase deadlocks with no legal move.
  if (hasPendingChoices(state)) return choiceMoves(state)
  if (state.regroupResourced[state.activePlayer]) return []

  const moves: Action[] = state.players[state.activePlayer].hand.map(
    (_, handIndex): Action => ({ type: 'resourceCard', handIndex }),
  )
  moves.push({ type: 'skipResource' })
  return moves
}

// Re-exported for callers that only need affordability checks.
export { readyResourceCount }
