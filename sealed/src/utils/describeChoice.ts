import type { GameState, PendingChoice, PlayFromZone, PlayerId } from '../engine/types'
import { getCardDefinition } from '../engine/abilities'
import { discloseRemaining } from '../engine/effects'
import { payWithUnits, usableCreditTokens } from '../engine/payment'
import type { DescribePart } from './describeAction'
import type { Action } from '../engine/actions'

/**
 * What a play's zone is called in a prompt. One table for every site that names a zone, so a new
 * zone cannot reach players as its internal name the way a choice kind once did (#379/#380).
 */
export function playFromZoneName(zone: PlayFromZone): string {
  switch (zone) {
    case 'hand': return 'your hand'
    case 'deckTop': return 'the top of your deck'
    case 'opponentDeckTop': return "the top of your opponent's deck"
    case 'resources': return 'your resources'
    case 'opponentResources': return "your opponent's resources"
    case 'handOrResources': return 'your hand or resources'
    case 'discard': return 'your discard pile'
    case 'opponentDiscard': return "your opponent's discard pile"
    case 'anyDiscard': return 'either discard pile'
    case 'handOrDiscard': return 'your hand or discard pile'
    case 'handOrAnyDiscard': return 'your hand or either discard pile'
    case 'captured': return 'the cards your units are guarding'
  }
}

/**
 * Choice kinds resolved by clicking a highlighted card on the board rather than a menu button.
 * These are the ones that need a prompt: the highlight alone doesn't say what is being asked,
 * which is easy to misread when the choice was raised by the opponent's card (#370).
 *
 * Kept here rather than in the component so the prompt table and the board-highlight logic
 * can't drift apart.
 */
export const BOARD_TARGET_KINDS = [
  'mayDamage', 'mayAdvantageEach', 'mayDamageExhaust', 'mayLastingBuff', 'mayGiveAdvantage',
  'mayExhaustLeaderGiveAdvantage', 'mayExhaustLeaderExhaustUnit', 'mayExhaustUnit',
  'selectDamageTarget', 'selectHealTarget', 'selectUnitToExhaust',
  'selectUnitToDefeat', 'selectUniqueUnitToDefeat', 'opponentGivesAdvantage', 'mayGiveTokens',
  'multiPick', 'distributeDamage', 'distributeTokens', 'variableStrike', 'healForAdvantage',
  'returnFriendlyUnit', 'selectPair', 'exploit', 'payWith',
  'selectUnitThen', 'selectUnitToReady', 'selectUnitToReturn', 'selectUnitToSteal', 'selectFriendlyUnit',
  'selectDistributeSource', 'attachPlayedCard', 'mayPlayUpgradeFree',
  'distributeHealing', 'distributeIndirectDamage', 'damageAnyBases', 'enterAsCopy',
] as const satisfies readonly PendingChoice['kind'][]

/** Board-target kinds picked again and again until Done (or until the amount is spent). */
const REPEATABLE_KINDS: readonly BoardTargetKind[] = [
  'multiPick', 'distributeDamage', 'distributeTokens', 'exploit', 'payWith', 'distributeHealing', 'distributeIndirectDamage', 'damageAnyBases',
]
export const isRepeatable = (choice: PendingChoice): boolean => (REPEATABLE_KINDS as readonly string[]).includes(choice.kind)

/**
 * How much of a distributed amount is placed, for the allocation HUD: a label and "spent / total".
 * Undefined for a choice that is not a distribution.
 */
export function allocation(choice: PendingChoice): { label: string; spent: number; total: number } | undefined {
  switch (choice.kind) {
    case 'distributeDamage': return { label: 'Damage', spent: choice.total - choice.remaining, total: choice.total }
    case 'distributeTokens': return { label: 'Tokens', spent: choice.total - choice.remaining, total: choice.total }
    case 'distributeIndirectDamage': return { label: 'Indirect damage', spent: choice.total - choice.remaining, total: choice.total }
    case 'distributeHealing': return { label: 'Healing', spent: choice.healed, total: choice.healed + choice.remaining }
    default: return undefined
  }
}

export type BoardTargetKind = (typeof BOARD_TARGET_KINDS)[number]

/**
 * Whether a choice, given every legal move that answers it, is asked in the button overlay.
 *
 * Only when its answers are buttons, and at least one of them is not the decline. Any answer that
 * names an attack, a unit, a base or a hand card means the choice is answered by clicking that thing
 * (Ambush, Support, an attack-now, a unit to return, a card to play from hand), and an overlay over
 * the board would leave the decline as the only thing to press. Those keep their affordance, with the
 * decline beside it in the action column. The split is by how a choice is answered, not by its kind.
 */
export function answeredWithButtons(answers: readonly Action[]): boolean {
  const buttons = answers.every(a =>
    a.type === 'skipTrigger'
    || (a.type === 'acceptChoice' && a.targetInstanceId === undefined && a.baseTarget === undefined && a.handIndex === undefined))
  return buttons && answers.some(a => a.type === 'acceptChoice')
}

/** "a ready unit", narrowed the way the card narrows it: "a damaged non-leader Vehicle unit". */
function attackerPhrase(choice: PendingChoice & { kind: 'mayAttackAnyUnit' }): string {
  const f = choice.attacker ?? {}
  if (f.only) return 'the chosen unit'
  const words = [
    choice.exhausted ? undefined : 'ready',
    f.damaged ? 'damaged' : undefined,
    f.unique ? 'unique' : undefined,
    f.nonLeader ? 'non-leader' : undefined,
    f.arena,
    f.trait,
  ].filter((w): w is string => w !== undefined)
  const phrase = [...words, 'unit'].join(' ')
  if (f.exclude?.length) return `another ${phrase}`
  return `${/^[aeiou]/i.test(phrase) ? 'an' : 'a'} ${phrase}`
}

function cardRef(state: GameState, rawId: string | undefined, controller: PlayerId): DescribePart[] {
  // A `GRANT_*` ability carrier is not a real card and has no database entry, so name the card it
  // belongs to instead. That is the card the player actually played (#374).
  const cardId = rawId ? getCardDefinition(rawId)?.sourceCardId ?? rawId : undefined
  const name = cardId ? state.cards[cardId]?.name : undefined
  return cardId && name ? [{ cardId, controller, text: name }] : []
}

/**
 * The card that raised this choice. Every choice can name one now that the ability dispatcher
 * stamps `source` automatically (#374); the `unitId` branch is preferred where present because it
 * resolves to the live in-play card, which is more specific than the stamp.
 *
 * Exported so a test can assert the guarantee holds for every choice a real game raises.
 */
export function choiceSourceRef(state: GameState, choice: PendingChoice): DescribePart[] {
  return sourceRef(state, choice)
}

function sourceRef(state: GameState, choice: PendingChoice): DescribePart[] {
  const controller = choice.controller
  if ('unitId' in choice && typeof choice.unitId === 'string') {
    for (const side of ['player', 'opponent'] as PlayerId[]) {
      const unit = state.players[side].units.find(u => u.instanceId === choice.unitId)
      if (unit) return cardRef(state, unit.cardId, side)
    }
  }
  if ('source' in choice && choice.source) return cardRef(state, choice.source.cardId, choice.source.controller)
  if ('cardId' in choice && typeof choice.cardId === 'string') return cardRef(state, choice.cardId, controller)
  return []
}

function tokenName(state: GameState, id: string): string {
  return state.cards[id]?.name ?? 'token'
}

/** A card's printed name for use inside a prompt sentence, degrading to a neutral noun. */
/** What a paying step's cost is for, named from the action it stands in front of. */
export function paidFor(state: GameState, choice: Extract<PendingChoice, { kind: 'payWith' }>): string {
  const id = paidForCard(state, choice)
  switch (choice.resume.type) {
    case 'playUnit': case 'playEvent': case 'playUpgrade': case 'playBaseUpgrade':
    case 'smuggle': case 'playFromDiscard': case 'useDiscardAction': return id ? cardName(state, id) : 'this card'
    case 'useAbility': case 'useLeaderAbility': case 'useBaseAbility': return `${cardName(state, id ?? '')}'s action`
    default: return id ? cardName(state, id) : 'this cost'
  }
}

/** The card a paying step's cost is for: the card being played, or the card whose action it is. */
export function paidForCard(state: GameState, choice: Extract<PendingChoice, { kind: 'payWith' }>): string | undefined {
  const a = choice.resume
  const p = state.players[choice.controller]
  switch (a.type) {
    case 'playUnit': case 'playEvent': case 'playUpgrade': case 'playBaseUpgrade': return p.hand[a.handIndex]
    case 'smuggle': return p.resources[a.resourceIndex]?.cardId
    case 'playFromDiscard': return state.discardPlayGrants?.[a.grantIndex]?.cardId
    case 'useDiscardAction': return p.discard[a.discardIndex]
    case 'useAbility': return a.cardId
    case 'useLeaderAbility': return p.leader.cardId
    case 'useBaseAbility': return a.cardId ?? p.base.cardId
    default: return choice.source?.cardId
  }
}

function cardName(state: GameState, id: string): string {
  return state.cards[id]?.name ?? 'the card'
}

/**
 * What a damage or heal choice can actually be aimed at, following BOTH target lists.
 *
 * Reading only the base list says "unit or base" for a card that offers no units at all, which
 * invites a click that cannot be made: "deal 2 damage to a base" is a real and common wording.
 */
function targetNoun(choice: { unitTargets: string[]; baseTargets: PlayerId[] }): string {
  const units = choice.unitTargets.length > 0
  const bases = choice.baseTargets.length > 0
  if (units && bases) return 'unit or base'
  return bases ? 'base' : 'unit'
}

/**
 * What this choice is asking the player to do, in describe-parts form so any card it names
 * renders as a hover-to-zoom reference.
 *
 * Where the choice records the card that raised it, the prompt leads with that card — the
 * "why am I being asked this?" case the ticket cares about most. Most kinds don't carry a
 * source yet (#374 adds one); those simply omit it rather than guessing.
 */
export function describeChoiceParts(state: GameState, choice: PendingChoice): DescribePart[] {
  const source = sourceRef(state, choice)
  const lead = source.length > 0 ? [...source, ': '] : []
  // Capitalise the instruction when it stands alone; after a card name it reads as a clause.
  return lead.length === 0 ? describeChoiceQuestion(state, choice) : [...lead, ...choiceBody(state, choice)]
}

/** The question alone, capitalised, for a prompt that names the card that asked on its own (the phone's). */
export function describeChoiceQuestion(state: GameState, choice: PendingChoice): DescribePart[] {
  const body = choiceBody(state, choice)
  return typeof body[0] === 'string' ? [body[0].charAt(0).toUpperCase() + body[0].slice(1), ...body.slice(1)] : body
}

/** The card that raised this choice, for a prompt to show: the id of `choiceSourceRef`'s card. */
export function choiceSourceCard(state: GameState, choice: PendingChoice): string | undefined {
  const ref = sourceRef(state, choice).find(p => typeof p !== 'string')
  return ref && typeof ref !== 'string' ? ref.cardId : undefined
}

function choiceBody(state: GameState, choice: PendingChoice): DescribePart[] {
  switch (choice.kind) {
    case 'mayDamage':
      return [`choose a unit to deal ${choice.amount} damage to`]
    case 'selectDamageTarget':
      // The heal tail is part of the same effect (Grassroots Resistance), so it belongs in the
      // prompt: a player told only about the damage has no reason to look for the heal (#575).
      return [`choose a ${targetNoun(choice)} to deal ${choice.amount} damage to`
        + (choice.thenHealBase ? `, then heal ${choice.thenHealBase} from your base` : '')
        + (choice.thenReadyIfTrait ? `, readying it if it is a ${choice.thenReadyIfTrait}` : '')
        + (choice.thenDamage ? ', then damage another' : '')]
    case 'selectHealTarget':
      return [`choose a ${targetNoun(choice)} to heal ${choice.amount} damage from`]
    case 'mayDamageExhaust':
      return [`choose a ${choice.arena} unit to deal 1 damage to and exhaust`]
    case 'mayAdvantageEach':
    case 'mayGiveAdvantage':
      return ['choose a unit to give Advantage to']
    case 'opponentGivesAdvantage':
      return [`choose a unit to give ${choice.count} Advantage to`]
    case 'mayExhaustLeaderGiveAdvantage':
      return ['choose a unit to give Advantage to, this exhausts your leader']
    case 'mayExhaustLeaderExhaustUnit':
      return ['choose an enemy unit to exhaust, this exhausts your leader']
    case 'mayExhaustUnit':
    case 'selectUnitToExhaust':
      return ['choose a unit to exhaust']
    case 'selectUnitToDefeat':
      return ['choose a unit to defeat']
    case 'selectUniqueUnitToDefeat':
      return [choice.upgradeCandidates?.length ? `you control two copies of ${cardName(state, choice.cardId)}: choose one to defeat` : 'choose a unit to defeat']
    case 'mayLastingBuff': {
      const buff = [choice.power || choice.hp ? `+${choice.power ?? 0}/+${choice.hp ?? 0}` : '', ...(choice.keywords ?? []).map(k => k.name)].filter(Boolean).join(' & ')
      return [`choose a unit to give ${buff || 'a bonus'} this phase`]
    }
    case 'attachPlayedCard':
      return ['choose a unit to attach it to']
    case 'mayGiveTokens': {
      const name = tokenName(state, choice.token)
      return [`choose a unit to give ${choice.count > 1 ? `${choice.count} ${name} tokens` : `a ${name} token`} to`]
    }
    case 'distributeDamage':
      return [`deal damage across your targets: ${choice.total - choice.remaining} of ${choice.total} allocated`]
    case 'distributeIndirectDamage':
      return [`assign ${choice.remaining} indirect damage among your base and units, one point at a time`]
    case 'distributeHealing':
      return [choice.damageUnit
        ? `heal up to ${choice.remaining} more damage, one point at a time; this unit then takes ${choice.healed} so far`
        : `heal up to ${choice.remaining} more damage, one point at a time`]
    case 'distributeTokens':
      return [`hand out ${tokenName(state, choice.token)} tokens: ${choice.total - choice.remaining} of ${choice.total} allocated`]
    case 'variableStrike':
      return [`choose a unit to damage: ${choice.damagedAmount} if it is already damaged, otherwise ${choice.undamagedAmount}`]
    case 'healForAdvantage':
      return [`choose a unit to heal up to ${choice.maxHeal} damage from`]
    case 'returnFriendlyUnit':
      return ['choose one of your units to return to your hand']
    case 'selectArenaToGrant':
      return ['choose an arena; every unit in it is dealt 2 damage when it attacks this phase']
    case 'chooseMode':
      return ['choose which effect to take']
    case 'chooseNumber':
      return [choice.text ?? 'choose a number']
    case 'selectUnitToSteal':
      return ['choose an enemy unit to take control of']
    case 'peekTopDiscard':
      return ['choose a deck to look at the top card of']
    case 'selectPair': {
      // Two picks in sequence, so the prompt has to say WHICH one is being asked for now (#387).
      const verb = choice.mode === 'exhaust' ? 'exhaust' : 'defeat'
      return choice.chosenFriendly === undefined
        ? [`choose one of your units to ${verb}`]
        : [`choose an enemy unit to ${verb}`]
    }
    case 'multiPick': {
      // Optional chaining is deliberate: this is decoration over the board, and a malformed
      // choice must degrade to a vaguer prompt rather than throwing and blanking the screen.
      if (choice.spec?.mode === 'defeatForToken' || choice.spec?.mode === 'defeat') return ['choose units to defeat']
      if (choice.spec?.mode === 'dealEach') return [`choose units to deal ${choice.spec.amount} damage to each`]
      if (choice.spec?.mode === 'exhaust') return ['choose units to exhaust']
      return ['choose units to give Advantage to']
    }

    // ── Attacks granted by a keyword or an ability ────────────────────────────────────────────
    case 'ambush':
      return ['this unit may attack an enemy unit right now']
    case 'support':
      return ['choose another ready unit to attack with']
    case 'mayAttack':
      return ['you may attack with this unit']
    case 'mayAttackAnyUnit':
      return [`${choice.optional ? `you may attack with ${attackerPhrase(choice)}` : `choose ${attackerPhrase(choice)} to attack with`}`
        + (choice.restore > 0 ? `, it gains Restore ${choice.restore}` : '')]

    // ── Costs and yes/no offers ───────────────────────────────────────────────────────────────
    case 'payOrExhaust':
      return [choice.orReturn
        ? `pay ${choice.cost} to keep this unit in play, or return it to its owner's hand`
        : `pay ${choice.cost} to keep this unit ready, or let it exhaust`]
    case 'mayPayExhaustArena':
      return [`pay ${choice.cost} to exhaust every unit in an arena`]
    case 'mayPayToDraw':
      return [choice.cost > 0
        ? `pay ${choice.cost} to draw ${choice.draw === 1 ? 'a card' : `${choice.draw} cards`}`
        : `you may draw ${choice.draw === 1 ? 'a card' : `${choice.draw} cards`}`]
    case 'mayDeployLeader':
      return ['you may deploy your leader']
    case 'mayExhaustLeaderForAdvantage':
      return ['give the new unit an Advantage token, this exhausts your leader']
    case 'mayExhaustLeaderHealUnit':
      return [`heal ${choice.amount} damage from the unit, this exhausts your leader`]
    case 'mayExhaustLeaderBuffSelf':
      return [`give this unit +${choice.power}/+${choice.hp} this phase, this exhausts your leader`]
    case 'maySelfDamageHealBase':
      return [`deal ${choice.selfDamage} damage to this unit to heal ${choice.healBase} from your base`]
    case 'maySelfDamageShield':
      return [`deal ${choice.amount} damage to this unit to give a Shield token`]
    case 'mayCreateToken':
      return [`create ${choice.count > 1 ? `${choice.count} ${tokenName(state, choice.token)} tokens` : `a ${tokenName(state, choice.token)} token`}`]
    case 'mayDoubleTokens':
      return [`defeat this unit to create ${choice.count} more ${tokenName(state, choice.token)} tokens`]
    case 'mayCapture':
      return [`capture ${cardName(state, choice.cardId)} from your discard pile`]
    case 'mayDefeatSelfSearch':
      return ['defeat this unit to search your deck']
    case 'dealOwnBaseForDiscount':
      return [`deal another damage to your own base for a bigger discount (${choice.dealt} of ${choice.max} so far), or stop`]
    /** The #422 prompt: the generic fallback read as "pick something to hit", the opposite of this. */
    case 'mayPreventDamage':
      return [`${choice.costText ?? 'defeat a Shield'} to prevent ${choice.amount} damage to this unit`]
    case 'discardOrDamage':
      return [`discard a card from your hand to prevent ${choice.amount} damage to this unit`]
    case 'mayDefeatInstead':
      return [`defeat this unit instead of ${cardName(state, choice.upgradeCardId)} on your base`]

    // ── Picking a card, rather than a target on the board ─────────────────────────────────────
    case 'mayPlayTopFree':
      return [`play ${cardName(state, choice.cardId)} for free, or leave it`]
    case 'mayPlayUpgradeFree':
      return [`choose a unit to attach ${cardName(state, choice.cardId)} to for free`]
    case 'playUnitFromHand':
      return ['choose a unit to play from your hand']
    case 'selectFromDiscard':
      return ['choose a card to take from your discard pile']
    case 'chooseDiscardFate':
      return [`bottom ${cardName(state, choice.cardId)} and heal ${choice.heal}, or return it to your hand`]
    case 'selectDiscard':
      return [`choose ${choice.count === 1 ? 'a card' : `${choice.count} cards`} to discard from your hand`]
    case 'revealUnitFromHand':
      return ['reveal a unit from your hand; its cost sets the damage']
    case 'nameCard':
      return [choice.phaseBan
        ? 'name a card nobody may play this phase'
        : 'name a card the opponent may not play while this unit is out']
    case 'nameTrait':
      return ['name a Trait: enemy cards, including those not in play, lose it for this phase']
    case 'playCardFrom': {
      const price = choice.free ? ' for free' : choice.costDelta ? ` for ${Math.abs(choice.costDelta)} less` : ''
      const byTrait = choice.traitCostDelta
      const traitPrice = byTrait && !choice.free ? ` (${Math.abs(byTrait.costDelta)} less for a ${byTrait.trait} card)` : ''
      return [`choose a card to play from ${playFromZoneName(choice.zone)}${price}${traitPrice}`]
    }
    case 'playUsingSmuggle':
      return [`choose a card to play from your resources using Smuggle${choice.costDelta < 0 ? ` for ${-choice.costDelta} less` : ''}`]
    case 'mayResourceFromHand':
      return ['choose a card to resource from your hand, or keep them all']
    case 'chooseOne':
      return ['choose one effect']

    case 'chooseTriggerOrder':
      return ['choose which player resolves their triggered abilities first']

    case 'chooseNextTrigger':
      return ['choose which of your triggered abilities resolves next']

    // ── Searching the deck ────────────────────────────────────────────────────────────────────
    case 'search':
      return ['choose a ground unit to discard from the revealed cards']
    case 'searchDraw':
      return [choice.eligibleIndices.length === 0
        ? 'nothing matched; these go to the bottom of your deck'
        : choice.resourceIt
          ? 'choose a card to resource; the rest go to the bottom of your deck'
          : (choice.remaining ?? 1) > 1
            ? `choose a card to draw (up to ${choice.remaining} in all); the rest go to the bottom of your deck`
            : 'choose a card to draw; the rest go to the bottom of your deck']
    case 'searchPlayFree':
      return [choice.eligibleIndices.length > 0
        ? 'choose a card to play for free; the rest go to the bottom of your deck'
        : 'nothing playable; these go to the bottom of your deck']
    case 'searchPlayUpgrade':
      return [choice.eligibleIndices.length > 0
        ? `choose an upgrade to play on the unit, ${choice.discount} less to play`
        : 'nothing attaches; these go to the bottom of your deck']

    // ── Looking at cards ──────────────────────────────────────────────────────────────────────
    case 'lookAtHand':
      return [choice.mayDiscard
        ? choice.discardFilter === 'nonUnit'
          ? 'choose a non-unit card to discard from their hand'
          : choice.discardFilter === 'event'
            ? 'choose an event to discard from their hand'
            : choice.discardAspects
              ? 'choose a card sharing an aspect with that unit to discard from their hand'
              : 'choose a card to discard from their hand'
        : 'look at their hand']
    // The cards themselves are shown in the overlay only: a prompt can outlive it on the screen.
    case 'lookAtDeckTops':
      return ['look at the top card of each deck']
    case 'mayResourceTop':
      return ['put the top card of your deck into play as a resource, or decline']
    case 'mayDiscardTop':
      return [`discard ${cardName(state, choice.cardId)} from the top, or leave it there`]

    // ── Board targets not already covered above ───────────────────────────────────────────────
    case 'selectUpgradeToDefeat':
      return ['choose an upgrade to defeat']
    case 'selectUpgradeToReturn':
      return ["choose an upgrade to return to its owner's hand"]
    case 'selectUniqueToDefeat':
      return [`you control two copies of ${cardName(state, choice.cardId)}: choose one to defeat`]
    case 'selectUnitToReturn':
      return ["choose a unit to return to its owner's hand"]
    case 'selectUnitToReady':
      return ['choose a unit to ready']
    case 'selectFriendlyUnit':
      return ['choose a friendly unit']
    case 'selectUnitThen':
    case 'selectUpgradeThen':
    case 'selectHandCardThen':
      return [choice.optional ? `you may ${choice.text}` : choice.text]
    case 'choosePlayerThen':
      return [`choose a player to ${choice.text}`]
    case 'selectCardThen':
      return [choice.optional ? `you may ${choice.text}` : choice.text]
    case 'chooseArenaThen':
      return [`choose an arena to ${choice.text}`]
    case 'disclose': {
      // Says what's still needed, since a hand click alone reads as "play this card" otherwise.
      const hand = state.players[choice.controller].hand
      const contributed = choice.picks.flatMap(i => state.cards[hand[i]]?.aspects ?? [])
      const remaining = discloseRemaining(choice.need, contributed)
      const label = `disclose ${choice.need.join(' ')} (reveal cards from your hand with these aspect icons)`
      if (remaining.length === 0) return [`${label}, or Done`]
      return [choice.picks.length === 0 && choice.optional ? `you may ${label}` : `${label} (${remaining.join(', ')} still needed)`]
    }
    case 'mayPayThen': {
      const cost = choice.revealEvent ? 'reveal an event from your hand'
        : choice.damageSelf ? `deal ${choice.damageSelf} damage to this unit`
          : choice.cost > 0 ? `pay ${choice.cost}` : undefined
      return [cost ? `${cost} to ${choice.text}` : `you may ${choice.text}`]
    }
    case 'selectDistributeSource':
      return ['choose the unit whose power is spread as damage']
    case 'payWith': {
      // The step stands in front of an action that has not happened, so the prompt says what the cost
      // is for, how much it is, and what is left for ready resources to cover.
      const left = choice.cost - choice.credits - choice.units.length
      const units = payWithUnits(state, choice).length > 0 || choice.units.length > 0
      const credits = choice.credits > 0 || usableCreditTokens(state, choice.controller) > 0
      const how = credits && units ? 'defeat Credit tokens or exhaust friendly units' : units ? 'exhaust friendly units' : 'defeat Credit tokens'
      const as = units && !credits ? ' as if they were resources' : ''
      return [`${how} to pay for ${paidFor(state, choice)}${as} (${choice.cost} to pay), 1 less each, or Done (${left} left for your resources)`]
    }
    case 'exploit': {
      // Says what is being paid for and what each pick costs and saves, since the card is not on the
      // board yet and the highlight alone reads as "pick something to hit".
      const left = choice.limit - choice.picks.length
      if (choice.fromDiscard) {
        // An additional cost, not a discount: it saves nothing, so the prompt says what it buys.
        return [`put units that cost ${choice.maxCost} or less from your discard pile on the bottom of your deck to play ${cardName(state, choice.cardId)} with their "When Played" abilities (${left} more at most), or Done`]
      }
      if (choice.droids) return [`exhaust friendly units to pay for ${cardName(state, choice.cardId)} as if they were resources, 1 each (${left} more at most), or Done`]
      if (choice.credit) return [`defeat Credit tokens to pay for ${cardName(state, choice.cardId)}, 1 less each (${left} more at most), or Done`]
      const each = choice.damage === undefined ? 'defeat' : `deal ${choice.damage} damage to`
      const what = choice.resources ? 'ready resources you control' : 'friendly units'
      return [`${each} ${what} while playing ${cardName(state, choice.cardId)}, ${choice.discount} less each (${left} more at most), or Done`]
    }
    case 'damageAnyBases':
      return [choice.heal ? `heal ${choice.amount} damage from a base, or stop` : `deal ${choice.amount} damage to a base, or stop`]
    case 'mayCollectBounty':
      return ['you may collect this Bounty']
    case 'enterAsCopy':
      return [`you may have ${cardName(state, choice.cardId)} enter play as a copy of a unit, or Decline`]

    default: {
      // EXHAUSTIVE. Every choice kind above names what it is asking, so this is unreachable and TS
      // proves it: a new kind added to `PendingChoice` without a prompt fails to compile here rather
      // than silently shipping "choose a target on the board".
      //
      // That fallback is what #422 was. A damage-PREVENTION offer rendered as "choose a target on
      // the board", which reads as "pick something to hit", and the reporter reasonably concluded
      // the wrong player was being asked. 46 of the 71 kinds were in that state.
      const unhandled: never = choice
      void unhandled
      return ['choose a target on the board']
    }
  }
}
