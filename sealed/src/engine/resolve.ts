import type { Action, AttackTarget } from './actions'
import { note, record, unitRef, type Effect } from './journal'
import type { Arena, EngineCard, GameState, PlayerId, UnitState } from './types'
import type { DelayedEffect, HowPlayed, IfYouDo, IndirectDamageFollowUp, PendingChoice, PendingTrigger, PlayFromRef, PlayFromTail, PlayFromZone, TriggerContext, UpgradeRef, UsedAbility } from './types'
import { opponentOf, updatePlayer, activeChoice, findChoice, removeChoice, hasPendingChoices, pushChoice, isFortify, isUniqueDefeat, isPlot, recordBaseActionUsed, upgradeSideId, PLAYED_FROM_HAND, PLAYED_ELSEWHERE } from './types'
import { addLastingEffect, addDelayedEffect, clearLastingEffects, clearRoundEffects, clearNextUnitGrants, resetPhaseEvents, recordUnitEntered, recordBaseAttacked, recordCardPlayed, recordUnitAttacked, recordActionStarted, markAbilityUsed, spendNextUnitGrants, addDiscardPlayGrant, dropDiscardPlayGrant, removeTraitFromCards } from './types'
import { addResourceFromHand, readyAllResources } from './resources'
import { canPay, pay, payAsked, payable, payingStepFor, pickPayWith, payPayWith, finishPayWith, withoutPaying, unitCostPayers } from './payment'
import { legalMoves, canTakePilot, effectiveCost, aspectPenalty, exploitTerms, exploitCost, exploitAffordable, raiseExploit, discardUnitPicks, discardForCostIndices, canAffordFromHand, affordableHandUnits, handUnitCost, offerAttack, ambushHasTarget, zoneCards, zoneCardOwner, zoneHolder, grantZoneRef, playFromCost, playFromBudget, playFromCandidates, validPlayTargets, selfPayingResource, smuggleTerms, smuggleCostUnits, type PlayFromTerms } from './legalMoves'
import { abilityBlank, abilityCardIds, playedEventBlanked,cardAbilitiesBlanked, leaderAbilitiesBlanked, collectAbilityUsed, collectArrivalTriggers, collectCardTriggers, collectPlayerTriggers, collectUnitTriggers, getCardDefinition, actionAbilityKey, leaderActions,baseEpicAction, baseActionKey, baseSourceId, usableBaseActions, stampChoiceSource, runAttributed, resumeAbility, runBountyCollection, whileResolving, type TriggerPoint } from './abilities'
import { applyUnitDamage, dealDamageToUnit, defeatForCost, defeatUnit, defeatUnits, sweepStateBasedDefeats, preventionOffer, isDoomed, damageRecipient } from './combat'
import { drainTriggers, enqueueTriggers, holdTriggers, pickNextTrigger, releaseTriggers, setProbeStepper } from './triggerQueue'
import { KEYWORD_AMBUSH, KEYWORD_RESTORE, KEYWORD_SHIELDED, KEYWORD_SUPPORT } from './cardDefinitions'
import { afterResourcing, exhaustUnit, findUnit, giveToken, giveTokens, giveMixedTokens, attachUpgrades, collectUpgradeAttached, fireBatch, collectUnitsTrigger, dealDamageToBase, baseDamageAfterPrevention, defeatUpgradeAt, healUnit, healBase, resourceTopOfDeck, drawCards, discardFromHand, createTokenUnit, createTokenUnits, friendlyUnitsEnterReady, returnCardFromDiscardToHand, returnUnitToHand, grantNextUnit, readyUnit, readyResource, searchCount, discardCards, discardTaken, revealedFromHand, bottomTopCards, returnUpgradeToHand, defeatTokensOn, leaderCanExhaust, exhaustLeader, takeControlOfUnit, returnControlledUnits, returnControlledResources, unitCannotReady, defeatBaseUpgrade, upgradeAt, defeatResources, appendCaptured, captureUnit, friendlyCreditTokens, defeatCreditTokens, moveCardFromDiscardToDeckBottom, forceUse, putUnitIntoPlay, handOverAttack } from './effects'
import { seededShuffle, nextSeed } from './rng'
import { effectivePower, effectiveHp, friendlyAdvantageInert } from './stats'
import { hasKeyword, cardHasTrait, grantMatches, unitHasKeyword, unitKeywordValue, unitNegatesOverwhelm, unitDealsDamageFirst, unitDealsDamageLast, unitSpillsExcessToUnit, unitHasTrait, unitDealsNoCombatDamage, unitDealsCombatDamageByHp } from './keywords'
import { TOKEN_SHIELD, TOKEN_ADVANTAGE, TOKEN_EXPERIENCE, hasToken } from './tokenUpgrades'
import { TOKEN_MANDALORIAN } from './tokenUnits'

/**
 * Action resolver — pure `(state, action) => state`.
 *
 * Legality lives in the legal-move generator; the resolver applies actions and
 * throws on engine-invariant violations (wrong phase, unknown ids, game over)
 * rather than re-validating game rules.
 */
/**
 * Apply an action, then settle state-based defeats — an effect that LOWERS a unit's HP
 * (Morgan Elsbeth's −2/−2) defeats it without dealing damage, so every action ends with a sweep.
 */
export function resolve(state: GameState, action: Action): GameState {
  // Whose action this is, read before anything can move `activePlayer`. Answering a handed-over
  // choice is still the marked player's action, not the answerer's (see `rememberActor`).
  const actor = state.pendingResumeActive ?? state.activePlayer
  const next = resolveAction(startsAction(state, action) ? recordActionStarted(state, actor) : state, action)
  // Advance the randomness stream once per action, whether or not this action consumed any.
  // Keeping the step here — rather than wherever a consumer happens to draw — is what makes a
  // move list replay to an identical state: the seed depends only on the sequence of actions.
  const stepped = { ...next, rngSeed: nextSeed(next.rngSeed) }
  if (stepped.winner !== null) return stepped
  // "When this unit leaves play, that unit's owner takes control of it" (Grand Moff Tarkin), and of a
  // resource (DJ), is settled here, once per action, rather than at each of the ways a unit can leave play.
  const swept = checkWin(sweepStateBasedDefeats(returnControlledResources(returnControlledUnits(stepped, false))))
  return rememberActor(settleChoiceControl(uniqueChecks(swept), actor), actor)
}

/** {@link resolve}, with everything it did to the board (`journal.ts`). For a reader that tells the player; the AI uses `resolve`. */
export function resolveRecorded(state: GameState, action: Action): { state: GameState; effects: Effect[] } {
  const { result, effects } = record(() => resolve(state, action))
  return { state: result, effects }
}

// The trigger queue asks whether an ability's place in the order could be seen by answering the
// choices on the way, which takes the resolver it cannot import.
setProbeStepper({ moves: legalMoves, step: resolve })

/**
 * Whether `action` begins a new action-phase action, rather than answering a choice or a trigger
 * left by the one in progress, or dealing with a concession (which is not a game action).
 */
function startsAction(state: GameState, action: Action): boolean {
  return state.phase === 'action' && !hasPendingChoices(state) && (state.pendingTriggers ?? []).length === 0
    && !['concede', 'offerConcession', 'acceptConcession', 'declineConcession'].includes(action.type)
}

/**
 * Final safety net after the per-action defeat sweep. That sweep can fire a reactive trigger
 * (`whenFriendlyUnitDefeated`, `whenEnemyUnitDefeated`, `whenDefeated`) that raises a "may" choice
 * controlled by the NON-active player — Bothan-5 offering to capture when its controller's unit dies
 * on the opponent's turn is the canonical case. `choiceMoves` only serves the active player's
 * choices, so such a choice is unanswerable and the game hangs (found by the AI bench, #390).
 *
 * Hand control to a controller who can answer, remembering who to return to (`pendingResumeActive`)
 * unless an earlier interjection already set it. This only ever fires on an otherwise-stuck position
 * — one where the active player controls NONE of the pending choices, which is exactly the set of
 * states that currently have no legal move — so it cannot disturb a turn that was progressing.
 *
 * `actor` is the player whose action this is, which is not always the one holding `activePlayer` on
 * the way in: a drain that stopped on a choice leaves it on that trigger's controller.
 */
function settleChoiceControl(state: GameState, actor: PlayerId): GameState {
  if (state.winner !== null || !hasPendingChoices(state)) return state
  // A unique rule defeat at the front is answered first, by its controller, whoever holds the turn.
  const front = state.pendingChoices![0]
  if (!isUniqueDefeat(front) && state.pendingChoices!.some(c => c.controller === state.activePlayer)) return state
  const controller = front.controller
  if (controller === state.activePlayer) return state
  return { ...state, activePlayer: controller, pendingResumeActive: state.pendingResumeActive ?? actor }
}

/**
 * Remember whose action is still unfinished (#696).
 *
 * `activePlayer` says both whose turn it is and who is being asked right now, and answering a
 * choice can raise one for the OTHER player: their own "defeat a unit" defeats a unit whose When
 * Defeated belongs to the other side, so control goes there to have it answered. With no record of
 * the actor, the queue drains with the answerer active and `advanceTurn` runs from them, giving the
 * player who acted a second action in a row.
 *
 * Stated once here, from the actor as it stood when the action began, rather than at each place
 * control changes hands. There are several of those — `resumeAfterChoice` passing to the other
 * side's outstanding choices, `drainTriggers` stopping on a choice with `activePlayer` left on the
 * trigger's controller — and each would otherwise have to infer the actor from a board that has
 * already moved on.
 *
 * Only while something is still outstanding, and never over a marker already set: a marker that
 * outlives its choices restores a player who is not acting (`resumeMarker.test.ts`).
 */
function rememberActor(state: GameState, actor: PlayerId): GameState {
  if (state.winner !== null || state.pendingResumeActive !== undefined || state.activePlayer === actor) return state
  if (!hasPendingChoices(state) && (state.pendingTriggers ?? []).length === 0) return state
  return { ...state, pendingResumeActive: actor }
}

/**
 * Answer a choice as the card that raised it: damage the answer deals without naming a source is that
 * card's, exactly as it would be had the ability dealt it without asking. A choice a card raises from a
 * combat (the defender's prevention offer) names the damage's own source, and combat damage names its
 * dealer explicitly, so the attack the answer resumes reads the same either way.
 */
function answeredAs(state: GameState, choice: PendingChoice | undefined, answer: (s: GameState) => GameState): GameState {
  return choice?.source && choice.kind !== 'mayPreventDamage' ? whileResolving(state, choice.source, answer) : answer(state)
}

/** The state with any standing concession offer removed, as an absent field rather than an undefined one. */
function withoutOffer(state: GameState): GameState {
  const next = { ...state }
  delete next.concessionOffer
  return next
}

/**
 * Apply an action, with the paying step in front of it (`payment.ts`). Answering a `payWith` step is
 * dealt with here, since finishing it runs the action it stood in front of. Any other action that
 * would ask a player holding a Credit token or a paying unit to pay raises that step and does
 * nothing else; everything else goes straight to the dispatcher.
 */
function resolveAction(state: GameState, action: Action): GameState {
  const step = state.pendingChoices?.find((c): c is Extract<PendingChoice, { kind: 'payWith' }> => c.kind === 'payWith')
  if (step && state.winner === null && (action.type === 'skipTrigger' || action.type === 'acceptChoice') && action.choiceId === step.id) {
    return withoutPaying(action.type === 'skipTrigger'
      ? finishPayWith(state, step, dispatchAction)
      : action.credits !== undefined
        ? payPayWith(state, step, action.credits, dispatchAction)
        : pickPayWith(state, step, action.targetInstanceId, dispatchAction))
  }
  const asks = payingStepFor(state, action, dispatchAction)
  return asks ? pushChoice(state, asks) : dispatchAction(state, action)
}

function dispatchAction(state: GameState, action: Action): GameState {
  if (state.winner !== null) {
    throw new Error('Cannot resolve actions: the game is over')
  }
  if (state.concessionOffer !== undefined && !['acceptConcession', 'declineConcession', 'concede'].includes(action.type)) {
    throw new Error(`Cannot ${action.type}: a concession offer is waiting for an answer`)
  }

  switch (action.type) {
    case 'playUnit':
      return requirePhase(state, 'action', () => {
        const played = playUnit(state, action.handIndex)
        if (played.winner !== null) return played
        // An on-play trigger (Ambush) keeps the turn with the active player to
        // resolve it before passing. If the trigger raised an OPPONENT-controlled
        // choice (Ninth Sister: "an opponent discards…"), hand control to them first.
        if (activeChoice(played)) return resetPasses(handOffOpponentChoice(played, played.activePlayer))
        return advanceTurn(resetPasses(played))
      })
    case 'playEvent':
      return requirePhase(state, 'action', () => {
        const played = playEvent(state, action.handIndex)
        if (played.winner !== null) return played
        // Like a unit's on-play trigger: a raised choice keeps the turn, and an opponent-controlled
        // one hands over first.
        if (activeChoice(played)) return resetPasses(handOffOpponentChoice(played, played.activePlayer))
        return advanceTurn(resetPasses(played))
      })
    case 'playFromDiscard':
    case 'useDiscardAction':
      return requirePhase(state, 'action', () => {
        const played = action.type === 'playFromDiscard'
          ? takeDiscardPlayGrant(state, action.grantIndex, action.targetInstanceId)
          : useDiscardAction(state, action.discardIndex, action.targetInstanceId)
        if (played.winner !== null) return played
        // Like every other play: a choice the card raises keeps the turn, and an opponent-controlled
        // one hands over first.
        if (activeChoice(played)) return resetPasses(handOffOpponentChoice(played, played.activePlayer))
        return advanceTurn(resetPasses(played))
      })
    case 'smuggle':
      return requirePhase(state, 'action', () => {
        // A Smuggle play an ability made (Lando Calrissian) answers that ability's choice: it is
        // consumed, the play is made at the choice's discount, and the card's own text carries on.
        const choice = action.choiceId ? findChoice(state, action.choiceId) : undefined
        if (choice?.kind === 'playUsingSmuggle') {
          let next = takeSmuggle(removeChoice(state, choice.id), choice.controller, action, choice.costDelta)
          if (next.winner === null && choice.then) next = runIfYouDo(next, choice.then)
          return next.winner !== null ? next : resumeAfterChoice(next, choice)
        }
        const played = takeSmuggle(state, state.activePlayer, action)
        if (played.winner !== null) return played
        // Like every other play: a choice the card raises keeps the turn, and an opponent-controlled
        // one hands over first.
        if (activeChoice(played)) return resetPasses(handOffOpponentChoice(played, played.activePlayer))
        return advanceTurn(resetPasses(played))
      })
    case 'playUpgrade':
      return requirePhase(state, 'action', () => {
        const played = playUpgrade(state, action.handIndex, action.targetInstanceId, action.piloting === true)
        // A raised choice (Camtono's look-at, the unique-rule defeat) keeps the turn.
        if (played.winner === null && activeChoice(played)) return resetPasses(played)
        return played.winner !== null ? played : advanceTurn(resetPasses(played))
      })
    case 'deployLeader':
      return requirePhase(state, 'action', () => {
        // Deploying a Support leader opens a support attack — hold the turn to resolve it.
        const deployed = action.targetInstanceId === undefined ? deployByAction(state) : deployLeaderAsPilot(state, state.activePlayer, action.targetInstanceId)
        // A When Deployed an opponent answers (Admiral Trench) hands control to them first.
        return activeChoice(deployed) ? resetPasses(handOffOpponentChoice(deployed, deployed.activePlayer)) : advanceTurn(resetPasses(deployed))
      })
    case 'useAbility':
      return requirePhase(state, 'action', () => useAbility(state, action.instanceId, action.cardId, action.index))
    case 'useLeaderAbility':
      return requirePhase(state, 'action', () => useLeaderAbility(state, action.index, action.targetInstanceId))
    case 'useBaseAbility':
      return requirePhase(state, 'action', () => (action.cardId === undefined ? useBaseAbility(state) : useBaseUpgradeAction(state, action.cardId, action.index ?? 0)))
    case 'playBaseUpgrade':
      return requirePhase(state, 'action', () => {
        const played = playBaseUpgrade(state, action.handIndex)
        if (played.winner === null && activeChoice(played)) return resetPasses(handOffOpponentChoice(played, played.activePlayer))
        return played.winner !== null ? played : advanceTurn(resetPasses(played))
      })
    case 'attack':
      return requirePhase(state, 'action', () => {
        // An attack can be how a pending choice is ANSWERED. `choiceId` names which one: the
        // player may act on any of their outstanding choices, not just the queue head, so
        // inferring it left the answered choice pending and the attack looked stuck (#376 item 5).
        // Falling back to the head keeps hand-written actions and older records working.
        const choice = action.choiceId ? findChoice(state, action.choiceId) : activeChoice(state)
        const grantCardId = choice?.kind === 'support'
          ? state.players[state.activePlayer].units.find(u => u.instanceId === choice.unitId)?.cardId
          : choice?.kind === 'mayAttack' || choice?.kind === 'mayAttackAnyUnit' ? choice.grantCardId : undefined
        let before = grantCardId ? grantAbilityCard(state, action.attackerId, grantCardId) : state
        // A rider's own question (Asajj Ventress: which way to swap) is answered before the batch resolves.
        if (grantCardId) before = getCardDefinition(grantCardId)?.whenLent?.(before, action.attackerId, before.activePlayer) ?? before
        // Thrawn front: the chosen attacker gains Restore N for this attack.
        if (choice?.kind === 'mayAttackAnyUnit' && choice.restore > 0) {
          before = updatePlayer(before, before.activePlayer, {
            units: before.players[before.activePlayer].units.map(u =>
              u.instanceId === action.attackerId ? { ...u, grantedKeywords: [{ name: 'Restore', value: choice.restore }] } : u,
            ),
          })
        }
        // An Ambush attack is the one resolving the entering unit's ambush choice (Heroic Purrgil).
        const viaAmbush = choice?.kind === 'ambush' && choice.unitId === action.attackerId
        // "Even if it's exhausted" (Dogfight): only the choice that says so lets an exhausted unit attack.
        const mayBeExhausted = choice?.kind === 'mayAttackAnyUnit' && choice.exhausted === true
        let attacked = attack(before, action.attackerId, action.target, viaAmbush, mayBeExhausted)
        // Consume the choice this attack resolved, by id: `popChoice` drops the head, which is
        // not necessarily the one answered. Support-granted keywords are cleared inside
        // completeAttack (after they're used), so they survive a mid-combat On Defense suspension.
        if (choice) attacked = removeChoice(attacked, choice.id)
        if (attacked.winner !== null) return attacked
        // A choice the attack raised keeps the turn to resolve it first. A defender's own trigger
        // (whenDefeated) is controlled by the defender, so hand control to them; remember the
        // attacker (`pendingResumeActive`) so the turn advances once every post-combat trigger drains.
        // Post-combat triggers are owed as ABILITIES, so the batch is drained here rather than having
        // been run inside `finishDefeats`: that is what leaves an ordering decision to offer.
        const settled = drainTriggers(attacked)
        if (settled.winner !== null) return settled
        if (hasPendingChoices(settled) || (settled.pendingTriggers ?? []).length > 0) {
          const handed = handOffOpponentChoice(settled, attacked.activePlayer)
          return handed.pendingResumeActive !== undefined ? handed : { ...handed, pendingResumeActive: attacked.activePlayer }
        }
        // A full drain restores `activePlayer` itself, so the tail below sees the attacker.
        attacked = settled
        // Taking the attack is how you ANSWER an Ambush / Support / "you may attack" choice, so it
        // owes the same follow-through as answering from the menu: above all the turn transition
        // `takeInitiative` parked while the choice was outstanding. Ending on a bare `advanceTurn`
        // left `pendingInitiativeEndsPhase` set, so the phase ran on and the flag stayed armed to
        // force a regroup at an unrelated later moment.
        if (choice) return resumeAfterChoice(attacked, choice)
        return advanceTurn(resetPasses(attacked))
      })
    case 'takeInitiative':
      return requirePhase(state, 'action', () => takeInitiative(state))
    case 'pass':
      return requirePhase(state, 'action', () => pass(state))
    // Conceding is outside the turn structure: the acting player loses at once.
    case 'concede':
      return { ...withoutOffer(state), winner: opponentOf(state.activePlayer), concededBy: state.activePlayer }
    case 'offerConcession':
      return requirePhase(state, 'action', () => {
        if (hasPendingChoices(state)) throw new Error('Cannot offer to concede while a choice is pending')
        if ((state.concessionDeclined ?? []).includes(state.activePlayer)) throw new Error('Cannot offer to concede again: the offer was declined')
        return { ...state, concessionOffer: state.activePlayer, activePlayer: opponentOf(state.activePlayer) }
      })
    case 'acceptConcession': {
      const offerer = state.concessionOffer
      if (offerer === undefined) throw new Error('Cannot accept a concession: none was offered')
      return { ...withoutOffer(state), winner: opponentOf(offerer), concededBy: offerer }
    }
    case 'declineConcession': {
      const offerer = state.concessionOffer
      if (offerer === undefined) throw new Error('Cannot decline a concession: none was offered')
      return { ...withoutOffer(state), activePlayer: offerer, concessionDeclined: [...(state.concessionDeclined ?? []), offerer] }
    }
    // Choices are not action-phase-only: `whenReadies` raises them at round start and
    // `whenRegroupStarts` during regroup (Alphabet Squadron U-Wing). Gating them on the
    // action phase would deadlock those — there'd be no legal move.
    // Answering a choice often chains a follow-up ("if you do, ..."). Those are raised outside any
    // ability effect, so the dispatcher cannot attribute them; instead they INHERIT the answered
    // choice's source, which carries the original card down an arbitrarily long chain (#374).
    case 'skipTrigger': {
      const parent = action.choiceId ? findChoice(state, action.choiceId) : activeChoice(state)
      return promoteNested(state, inheritSource(state, answeredAs(state, parent, s => resolveSkip(s, action.choiceId)), parent), parent)
    }
    case 'acceptChoice': {
      const parent = findChoice(state, action.choiceId)
      const next = answeredAs(state, parent, s => resolveAccept(s, action.choiceId, action.targetInstanceId, action.deckIndex, action.optionIndex, action.baseTarget, action.handIndex, action.cardName, action.traitName))
      return promoteNested(state, inheritSource(state, next, parent), parent)
    }
    case 'resourceCard':
      return requirePhase(state, 'regroup', () => regroupChoice(state, action.handIndex))
    case 'skipResource':
      return requirePhase(state, 'regroup', () => regroupChoice(state, null))
    case 'mulligan':
      return requirePhase(state, 'setup', () => setupDecision(state, true))
    case 'keepHand':
      return requirePhase(state, 'setup', () => setupDecision(state, false))
    case 'setupResource':
      return requirePhase(state, 'setup', () => setupResourceChoice(state, action.handIndex))
  }
}

/**
 * Pass a resolved choice's source on to whatever it raised. No source, nothing to inherit.
 *
 * The resolved choice's own id is treated as absent, because `resolveAccept` removes it first: a
 * choice bearing that id afterwards is a RE-OFFER (repeatable picks like `multiPick`,
 * `distributeDamage` and `dealOwnBaseForDiscount` re-push themselves under the same id), and it
 * needs the source just as much as a brand-new follow-up does.
 */
function inheritSource(before: GameState, after: GameState, parent: PendingChoice | undefined): GameState {
  if (!parent?.source) return after
  const withoutParent = { ...before, pendingChoices: (before.pendingChoices ?? []).filter(c => c.id !== parent.id) }
  return stampChoiceSource(withoutParent, after, parent.source)
}

/**
 * Move abilities triggered while ANSWERING a choice to the front of the queue (CR 7.6.11, 7.6.12).
 *
 * "After resolving a triggered ability A, if any new abilities were triggered while resolving it, the
 * new abilities are considered nested abilities and must be resolved before any other abilities
 * triggered at the same time as ability A." Each layer resolves fully before returning to an earlier
 * one.
 *
 * `pushChoice` appends, which is right for a BATCH of simultaneous triggers (`finishDefeats` fires one
 * per defeated unit, and they are genuinely at the same time) and wrong for a nested one, which was
 * landing behind the opponent's waiting trigger. The CR's own example is the test: Greedo and Vanguard
 * trade, Greedo's ability defeats Motti, and Motti's must resolve before Vanguard's.
 *
 * The distinction the engine can actually make is **when** the push happened: during a plain action it
 * is a batch, during the resolution of an answer it is nested. That is what this hook keys on, so no
 * flag has to be threaded through the effect layer.
 *
 * Relative order within each group is preserved: several nested abilities are themselves simultaneous
 * and belong to their controller to order (CR 7.6.9).
 *
 * **The answered choice's own id goes first.** A choice answered a step at a time (a disclose's picks,
 * an exploit's, `multiPick`) re-offers itself under its id, and a follow-up raised under it continues
 * the same ability. Either way ability A is still resolving, so it comes before the nested abilities and
 * before everything that was waiting. Counted as waiting, a part-made disclose fell behind an event's
 * hand-card choice, which then changed the hand under its picks and left no legal move.
 */
function promoteNested(before: GameState, after: GameState, parent: PendingChoice | undefined): GameState {
  const queue = after.pendingChoices ?? []
  if (queue.length < 2) return after
  const own = queue.filter(c => c.id === parent?.id)
  const waited = new Set((before.pendingChoices ?? []).map(c => c.id).filter(id => id !== parent?.id))
  const nested = queue.filter(c => !waited.has(c.id) && c.id !== parent?.id)
  if (own.length + nested.length === 0 || own.length + nested.length === queue.length) return after
  return { ...after, pendingChoices: [...own, ...nested, ...queue.filter(c => waited.has(c.id))] }
}

function requirePhase(state: GameState, phase: GameState['phase'], fn: () => GameState): GameState {
  if (state.phase !== phase) {
    throw new Error(`Action requires the ${phase} phase (current: ${state.phase})`)
  }
  return fn()
}

// ---------------------------------------------------------------------------
// Shared state helpers
// ---------------------------------------------------------------------------

function resetPasses(state: GameState): GameState {
  return state.consecutivePasses === 0 ? state : { ...state, consecutivePasses: 0 }
}

/**
 * Hand the turn to the other player. If they hard-passed by taking the
 * initiative, their turn resolves as an automatic pass (CR 1.15.5b) and the
 * turn bounces back — possibly ending the phase when it completes the
 * consecutive-pass pair.
 */
function advanceTurn(state: GameState): GameState {
  // "Take an extra action after this one": the turn stays, once.
  if (state.extraActionBy === state.activePlayer) return { ...state, extraActionBy: undefined }
  const next = opponentOf(state.activePlayer)
  if (state.initiativeTakenBy === next) {
    const passes = state.consecutivePasses + 1
    if (passes >= 2) return enterRegroup(state)
    return { ...state, consecutivePasses: passes } // active player unchanged
  }
  return { ...state, activePlayer: next }
}

// ---------------------------------------------------------------------------
// Setup phase (CR 5.2.1e–f): mulligan decisions, initiative holder first,
// then both players take 2 starting resources and round 1 begins.
// ---------------------------------------------------------------------------


function setupDecision(state: GameState, takeMulligan: boolean): GameState {
  if (state.setupStage !== 'mulligan') {
    throw new Error('Mulligan decisions are only legal in the mulligan stage of setup')
  }
  const playerId = state.activePlayer
  let next = state

  if (takeMulligan) {
    // Shuffle the entire hand back into the deck and draw a new 6 (CR 5.2.1e).
    const p = state.players[playerId]
    const reshuffled = seededShuffle([...p.hand, ...p.deck], state.rngSeed)
    next = updatePlayer(state, playerId, {
      hand: reshuffled.slice(0, p.hand.length),
      deck: reshuffled.slice(p.hand.length),
    })
    next = { ...next, rngSeed: nextSeed(state.rngSeed) }
  }

  // Initiative holder decides first; after the other player's decision the
  // resource stage begins, back with the initiative holder (CR 5.2.1f).
  if (playerId === next.initiative) {
    return { ...next, activePlayer: opponentOf(playerId) }
  }
  return { ...next, setupStage: 'resource', activePlayer: next.initiative }
}

const SETUP_RESOURCES = 2

/**
 * Resource one chosen hand card, facedown and ready (CR 5.2.1f). Each player
 * picks one card at a time until they hold two starting resources; once both
 * players are done, round 1's action phase begins with the initiative holder.
 */
function setupResourceChoice(state: GameState, handIndex: number): GameState {
  if (state.setupStage !== 'resource') {
    throw new Error('setupResource is only legal in the resource stage of setup')
  }
  const playerId = state.activePlayer
  const p = state.players[playerId]
  if (handIndex < 0 || handIndex >= p.hand.length) {
    throw new Error(`setupResource: invalid hand index ${handIndex}`)
  }

  const next = updatePlayer(state, playerId, {
    hand: p.hand.filter((_, i) => i !== handIndex),
    resources: [...p.resources, { cardId: p.hand[handIndex], exhausted: false }],
  })

  const mine = next.players[playerId].resources.length
  if (mine < SETUP_RESOURCES) {
    return next // same player picks again
  }
  if (playerId === next.initiative) {
    return { ...next, activePlayer: opponentOf(playerId) }
  }
  // The first action phase starts. Only leaders and bases are in play to hear it ("When the first
  // action phase starts", Nabat Village), and play begins with the initiative holder once whatever
  // they raised is answered.
  const started = checkWin(fireForAllUnits({ ...next, phase: 'action', activePlayer: next.initiative }, 'whenActionPhaseStarts'))
  if (started.winner !== null || !hasPendingChoices(started)) return { ...started, activePlayer: started.initiative }
  return { ...started, activePlayer: firstDecider(started, started.initiative), pendingRoundStart: true }
}

// ---------------------------------------------------------------------------
// Action phase
// ---------------------------------------------------------------------------

/**
 * The one door for playing a unit: put `cardId`, already taken out of whichever zone it was played from
 * and its cost dealt with, into play under `owner`. Records the card as played, handles Shielded/Hidden on
 * entry, opens the Ambush/Support pending choice, and fires "When Played". `playUnit` feeds it from hand;
 * abilities feed it from hand, a search, the discard and the top of the deck, and each of those is a play
 * too (CR 6.2.0a), so it counts for "if you played ... this phase". The caller does the win check
 * afterwards. `unitPlaySites.test.ts` fails on a new hand-built unit append, so a further zone comes
 * through here too.
 *
 * `resourcesPaid` is how many resources the caller exhausted for this play, recorded on the unit so an
 * ability can read it (Weequay Pirate: "if no resources were paid to play this unit"). The caller knows
 * it and the board no longer does, since payment happens before the unit exists. It defaults to 0, which
 * is what every free-play door pays.
 *
 * `fate` is what the ability playing the unit does to it before its own When Played resolves: defeats
 * it (Maul) or has another unit capture it (DJ).
 */
function playUnitCard(state: GameState, owner: PlayerId, cardId: string, ready?: boolean, resourcesPaid = 0, cardOwner?: PlayerId, exploited?: Exploited, how: HowPlayed = PLAYED_ELSEWHERE, fate?: EntryFate, copy?: { of?: string }): GameState {
  // "You may have this unit enter play as a copy of ..." (Clone): settled before it enters, so the play
  // is held in the choice and resumed here with `copy` once it is answered.
  if (copy === undefined) {
    const copiable = cardAbilitiesBlanked(state, cardId, owner) ? undefined : getCardDefinition(cardId)?.entersAsCopyOf
    const targets = copiable ? inPlayUnits(state).filter(u => copiable(state, u)).map(u => u.instanceId) : []
    if (targets.length > 0) {
      return pushChoice(state, {
        kind: 'enterAsCopy', id: `copy-${cardId}-${state.instanceCounter}`, controller: owner, cardId, targets,
        play: { ...(ready !== undefined ? { ready } : {}), resourcesPaid, ...(cardOwner ? { cardOwner } : {}), ...(exploited ? { exploited } : {}), how, ...(fate ? { fate } : {}) },
      })
    }
  }
  // A copy is the copied card in every respect but its traits, its uniqueness, and where it goes as it
  // leaves play (`physicalCardId`).
  const physicalCardId = copy?.of !== undefined ? cardId : undefined
  if (copy?.of !== undefined) cardId = copy.of
  // First, after the cost, so "first X each phase" sees this one as the first and nothing below reads
  // a record that is missing it.
  state = recordCardPlayed(state, owner, cardId)
  const card = state.cards[cardId]
  // Keywords the played unit gains on entry: its card's, plus any "next unit you play this phase"
  // grant (Sabine → Shielded) — so a granted Ambush/Shielded/Hidden fires just like a printed one.
  // "Your next unit …" grants matching this card — their keywords/enters-ready apply here
  // (the cost delta was already folded into `effectiveCost` at play time).
  const grants = (state.players[owner].nextUnitGrants ?? []).filter(g => grantMatches(card, g, state, owner))
  // "If you play this unit from your hand, it gains Ambush" (Millennium Falcon): keywords the card
  // gains for this play only, given the same way a grant's are. Gone with the card's abilities.
  const fromHand = how.from === 'hand' && !cardAbilitiesBlanked(state, cardId, owner) ? getCardDefinition(cardId)?.fromHandKeywords ?? [] : []
  const grantKeywords = [...grants.flatMap(g => g.keywords ?? []), ...fromHand]
  // Every "enters play ready" source, in one place: a caller override (`ready`), a Neel-style grant,
  // the card's own condition (Elzar Mann), or a friendly unit already in play (Ritual Dragon). Both the
  // construction below AND the revert-to-exhausted branch further down must honour all of them.
  const grantEntersReady = grants.some(g => g.entersReady) || (getCardDefinition(cardId)?.entersReady?.(state, owner) ?? false)
    || friendlyUnitsEnterReady(state, owner)
  const entersWith = (name: string): boolean => hasKeyword(state, cardId, name) || grantKeywords.some(k => k.name === name)
  // Ambush: the unit may immediately attack an enemy unit, so it enters ready.
  const ambush = entersWith('Ambush')
  const newUnit: UnitState = {
    instanceId: `u${state.instanceCounter}`,
    cardId,
    arena: card?.arena ?? 'ground',
    damage: 0,
    // Units normally enter exhausted (CR 1.5.4b); Ambush — or an ability (Fennec / Neel) — enters ready.
    exhausted: ready === true || grantEntersReady ? false : !ambush,
    isLeader: false,
    // Shielded and Hidden are applied below, from the unit's LIVE keywords once it is in play, so a
    // conditionally gained one counts exactly as a printed one does.
    upgrades: [],
    ...(resourcesPaid > 0 ? { resourcesPaidToPlay: resourcesPaid } : {}),
    ...(exploited && exploited.powers.length > 0 ? { exploitedPowers: exploited.powers } : {}),
    ...(how.smuggle ? { playedUsingSmuggle: true } : {}),
    // A unit played out of somebody else's discard pile or resource zone is still their card
    // (CR 1.5.2), so it is defeated into THEIR discard pile. `owner` here is the controller: the
    // array a unit sits in. `UnitState.owner` is only set where the two differ, as it is for a unit
    // whose control has changed hands. The permanent form, since nothing hands the card back.
    ...(cardOwner !== undefined && cardOwner !== owner ? { owner: cardOwner, controlUntil: 'permanent' as const } : {}),
    ...(physicalCardId ? { physicalCardId } : {}),
  }

  note(state, { kind: 'enter', unit: unitRef(newUnit, owner) })
  let next = updatePlayer(state, owner, { units: [...state.players[owner].units, newUnit] })
  next = { ...next, instanceCounter: state.instanceCounter + 1 }
  next = recordUnitEntered(next, owner, newUnit.instanceId) // "entered play this phase"
  // Consume the matching grants: give the unit their keywords for this phase (a lasting effect, so an
  // ongoing keyword like Sentinel counts too), and drop the consumed grants — a non-matching unit
  // leaves them in place for a later matching unit.
  if (grantKeywords.length > 0) next = addLastingEffect(next, { targetInstanceId: newUnit.instanceId, keywords: grantKeywords })
  // By identity, not by matching again: the unit is now on the board, and a filter that reads the board would see it.
  if (grants.length > 0) next = updatePlayer(next, owner, { nextUnitGrants: spendNextUnitGrants(next.players[owner].nextUnitGrants, grants) })

  // Hidden, from the live keywords, before anything reacts to the unit arriving.
  next = applyHidden(next, owner, newUnit.instanceId)

  // The unit is in play now, so read Ambush/Support from its LIVE keywords — an aura can strip them
  // (Domesticated Loth-Cat → "enemy units lose Ambush and Support"). Ambush: open the pending
  // attack only if there's an enemy to hit; otherwise the unit just enters exhausted, as normal.
  const inPlay = (): UnitState => next.players[owner].units.find(u => u.instanceId === newUnit.instanceId)!
  const exhaust = () => { next = updatePlayer(next, owner, { units: next.players[owner].units.map(u => (u.instanceId === newUnit.instanceId ? { ...u, exhausted: true } : u)) }) }
  const readyUp = () => { next = updatePlayer(next, owner, { units: next.players[owner].units.map(u => (u.instanceId === newUnit.instanceId ? { ...u, exhausted: false } : u)) }) }
  // Which of the keyword When Played abilities this unit brings to the batch below. The ready
  // state is settled here, since entering ready is part of entering play rather than part of the
  // ability; the ability itself is collected with everything else the play triggered.
  const keywordAbilities: string[] = shieldedOnEntry(next, inPlay())
  if (unitHasKeyword(next, inPlay(), 'Ambush')) {
    if (ambushHasTarget(next, inPlay(), owner)) {
      // Ambush always enters the unit ready so it can immediately attack, whether Ambush is printed
      // (already handled by `ambush` above) or only granted CONDITIONALLY once the unit is actually
      // in play (AT-ST Raider, Mandalorian Flagship, #412). The early `entersWith` check cannot see a
      // conditional grant: it runs before the unit exists, and a condition like "another non-unique
      // unit" looks the unit up by instance id. Correct it here against the live keyword set, which
      // does see it.
      if (inPlay().exhausted) readyUp()
    } else if (ready !== true && !grantEntersReady && !inPlay().exhausted) {
      exhaust() // no target → settle into a normal exhausted entry, unless an ability entered it ready
    }
    // Queued either way: whether it has a target is asked again as it resolves, since another ability
    // in the batch can give it one (Blue Leader moving itself to the ground) or take it away.
    keywordAbilities.push(KEYWORD_AMBUSH)
  } else {
    // No (or aura-stripped) Ambush: it was constructed ready only if the card printed Ambush, so revert
    // to the normal exhausted entry — unless an ability entered it ready (Fennec `ready`, or a Neel-style
    // enters-ready grant).
    if (ready !== true && !grantEntersReady && !inPlay().exhausted) exhaust()
    if (unitHasKeyword(next, inPlay(), 'Support')) keywordAbilities.push(KEYWORD_SUPPORT)
  }

  // One unit arriving is one event, so everything reacting to it is ONE batch: the controller orders
  // it and each ability resolves fully before the next begins. That is what lets an ability landing
  // later see the board the earlier ones left: a leader deployed by the batch is a friendly unit by
  // the time a "give a Shield to another friendly unit" in the same batch picks its targets (#529).
  // The units exploited to pay for it trigger in this same batch (CR 7.5.16.d).
  const keywordCtx = ready === true || grantEntersReady ? { ambushStaysReady: true } : undefined
  const arrivals = [...(exploited?.owed ?? []), ...collectEntersPlay(next, owner, newUnit.instanceId, cardId, keywordAbilities, { ...how, paid: resourcesPaid }, exploited?.borrowed, keywordCtx)]
  if (fate) {
    // "Play a unit from your hand … Then, defeat it. (When Played abilities resolve after the unit is
    // defeated.)" (Maul), and "The chosen unit captures it. (When Played abilities resolve after the
    // unit is captured.)" (DJ). Either is part of the ability that played it, so it happens while the
    // arrival's abilities are still owed: they are queued rather than fired, and the defeat's or the
    // capture's own batch nests under them (CR 7.6.11) and drains first. Nothing the unit's When Played
    // does to itself can land, which is exactly what the reminder text is there to say.
    const owed = enqueueTriggers(next, arrivals)
    // A capture fires only what it triggers, so the drain that resolves the arrival's own abilities is
    // made here; a defeat makes its own.
    next = 'defeat' in fate ? defeatUnit(owed, newUnit.instanceId) : drainTriggers(captureUnit(owed, fate.capturedBy, newUnit.instanceId))
  } else {
    next = fireBatch(next, arrivals)
  }
  return next // a second copy of a unique unit is settled by `uniqueChecks` as the step ends
}

/**
 * What exploiting units while playing a card leaves for the play: their defeats' abilities, and their
 * powers. `borrowed` is the other shape the step takes: cards whose "When Played" abilities the unit
 * arriving gains (Vernestra Rwoh), rather than units it defeated.
 */
interface Exploited { owed: PendingTrigger[]; powers: number[]; borrowed?: string[] }

/** What the ability playing a unit does to it before its own When Played resolves. */
type EntryFate = { defeat: true } | { capturedBy: string }

/** Finish a unit play an `enterAsCopy` choice held: as a copy of `copiedCardId`, or as itself. */
function resumeHeldPlay(state: GameState, choice: Extract<PendingChoice, { kind: 'enterAsCopy' }>, copiedCardId: string | undefined): GameState {
  const p = choice.play
  return checkWin(playUnitCard(state, choice.controller, choice.cardId, p.ready, p.resourcesPaid, p.cardOwner, p.exploited, p.how, p.fate, copiedCardId !== undefined ? { of: copiedCardId } : {}))
}

/**
 * Everything that triggers off a unit arriving, as one batch: its keyword abilities (Shielded, Ambush,
 * Support), its own "When Played" (CR 6.2.0f), and "when you play a unit" on the controller's
 * undeployed leader and their other units.
 *
 * **Shielded leads the batch.** Collection order is the order abilities resolve in wherever nobody is
 * asked, and the answer a bot gives when it cannot separate the options, so the Shield is the first
 * thing to arrive unless its controller says otherwise.
 *
 * `borrowed` names cards whose "When Played" abilities this unit GAINED as it was played (Vernestra
 * Rwoh's additional cost). They are collected with the arriving unit as their source, so "this unit"
 * in a borrowed ability means the borrower, and they join its own arrival batch: they triggered off
 * the same event, so the controller orders the lot (CR 7.6.9).
 */
function collectEntersPlay(state: GameState, owner: PlayerId, newUnitId: string, cardId: string, keywordAbilities: string[] = [], how: HowPlayed = PLAYED_ELSEWHERE, borrowed: string[] = [], keywordCtx?: TriggerContext): PendingTrigger[] {
  const entered = state.players[owner].units.find(u => u.instanceId === newUnitId)
  if (!entered) return []
  const owed: PendingTrigger[] = []
  // The caller read it from the live keywords, which is where a unit without its abilities loses it.
  if (keywordAbilities.includes(KEYWORD_SHIELDED)) owed.push(...collectCardTriggers('whenPlayed', KEYWORD_SHIELDED, owner, newUnitId))
  // A unit that arrives without its abilities (a name Galen Erso has named) has no When Played to fire.
  if (!abilityBlank(state, entered, owner)) {
    owed.push(...collectCardTriggers('whenPlayed', cardId, owner, newUnitId, how.from === 'hand' ? { playedFromHand: true } : undefined))
    for (const lent of borrowed) owed.push(...collectCardTriggers('whenPlayed', lent, owner, newUnitId))
    // Ambush / Support: keyword-printed When Played abilities, ordered with the rest.
    for (const kw of keywordAbilities) if (kw !== KEYWORD_SHIELDED) owed.push(...collectCardTriggers('whenPlayed', kw, owner, newUnitId, keywordCtx))
  }
  owed.push(...collectArrivalTriggers(state, 'whenPlayUnit', owner, newUnitId))
  owed.push(...collectPlayCard(state, owner, cardId, how, newUnitId))
  return owed
}

/**
 * "When you play a card" of any type, told which card it was and who played it. Collected on BOTH
 * players' leaders, bases and units, the playing player's first, because the point is also printed
 * from the far side ("when an opponent plays an event", Saw Gerrera), exactly as `whenDrawCards` is.
 * Every registration therefore compares `ctx.playingPlayer` against `ctx.owner`.
 *
 * A played unit is already in play when this is collected, so it hears its own play; `targetInstanceId`
 * names it, which is how "when you play another <kind of> card" leaves itself out (a copy of the same
 * card is another card).
 */
function collectPlayCard(state: GameState, playerId: PlayerId, cardId: string, how: HowPlayed = PLAYED_ELSEWHERE, playedUnitId?: string): PendingTrigger[] {
  const ctx = {
    playedCardId: cardId, playingPlayer: playerId,
    ...(how.from === 'resources' ? { playedFromResources: true } : {}),
    ...(how.smuggle ? { playedUsingSmuggle: true } : {}),
    ...(playedUnitId ? { targetInstanceId: playedUnitId } : {}),
    paidToPlay: how.paid ?? 0,
  }
  return [playerId, opponentOf(playerId)].flatMap(p =>
    [...collectPlayerTriggers(state, 'whenPlayCard', p, ctx), ...collectUnitsTrigger(state, 'whenPlayCard', p, ctx)])
}

/** Enoch: grant "next unit costs 1 less per 2 damage dealt to your base". */
function grantEnochDiscount(state: GameState, controller: PlayerId, dealt: number): GameState {
  const delta = Math.floor(dealt / 2)
  return delta > 0 ? grantNextUnit(state, controller, { costDelta: -delta }) : state
}

/** Space units among `revealed` whose cost fits `budget` (Admiral Ackbar). */
/**
 * Which revealed cards a search-and-play may take: units matching the searching card's own `filter`
 * that the combined-cost `budget` still covers, or — where the play is a discounted purchase rather
 * than a free one (`costDelta`) — the ones the player can currently afford.
 *
 * The filter comes from the choice rather than being hardcoded here. It used to be Ackbar's "space
 * unit", which is wrong for every other card that searches and plays (L3-37 takes Droids, Darth
 * Vader takes Villainy units), and silently offered nothing rather than failing.
 */
function ackbarEligible(
  state: GameState,
  revealed: string[],
  budget: number,
  filter?: { trait?: string; aspect?: string; arena?: 'ground' | 'space'; maxCost?: number },
  costDelta?: number,
  owner?: PlayerId,
): number[] {
  return revealed.flatMap((cardId, i) => {
    const c = state.cards[cardId]
    if (c?.type !== 'unit') return []
    if (filter?.arena && c.arena !== filter.arena) return []
    if (filter?.maxCost !== undefined && (c.cost ?? 0) > filter.maxCost) return []
    if (filter?.trait && !cardHasTrait(state, cardId, filter.trait, owner)) return []
    if (filter?.aspect && !(c.aspects ?? []).some(a => a.toLowerCase() === filter.aspect!.toLowerCase())) return []
    if (costDelta !== undefined && owner) {
      return Math.max(0, effectiveCost(state, owner, c) + costDelta) <= payable(state, owner) ? [i] : []
    }
    return (c.cost ?? 0) <= budget ? [i] : []
  })
}

/**
 * Admiral Ackbar's search: reveal the top 10, and if any space unit fits the cost-5 budget,
 * hold those cards out of the deck in a `searchPlayFree` choice; otherwise put the searched cards on
 * the bottom (nothing to play). The printed "shuffle after search" is approximated by bottoming the
 * leftovers in the order revealed — deterministic, and the order is hidden information either way.
 */
function startAckbarSearch(state: GameState, owner: PlayerId, choiceId: string): GameState {
  const p = state.players[owner]
  const depth = searchCount(state, owner, 10)
  const revealed = p.deck.slice(0, depth)
  const rest = p.deck.slice(depth)
  const eligibleIndices = ackbarEligible(state, revealed, 5, { arena: 'space' })
  // Pull the searched window out of the deck; leftover cards return to the bottom when the choice
  // ends. Raised even when nothing is playable (#413), so the player sees what they looked at.
  const pulled = updatePlayer(state, owner, { deck: rest })
  return pushChoice(pulled, { kind: 'searchPlayFree', id: choiceId, controller: owner, revealed, eligibleIndices, budget: 5, filter: { arena: 'space' } })
}

function playUnit(state: GameState, handIndex: number): GameState {
  const playerId = state.activePlayer
  const p = state.players[playerId]
  const cardId = p.hand[handIndex]
  const card = cardId ? state.cards[cardId] : undefined
  if (!card || card.type !== 'unit') {
    throw new Error(`playUnit: hand index ${handIndex} is not a playable unit`)
  }
  const exploit = exploitTerms(state, playerId, card)
  if (exploit) return raiseExploit(state, playerId, card.id, handIndex, exploit)

  const cost = effectiveCost(state, playerId, card)
  const next = updatePlayer(pay(state, playerId, cost), playerId, { hand: p.hand.filter((_, i) => i !== handIndex) })
  // whenPlayed effects can defeat a base, so the win check runs afterwards.
  return checkWin(playUnitCard(next, playerId, card.id, undefined, cost, undefined, undefined, PLAYED_FROM_HAND))
}

/**
 * Play an event: pay its cost, put the card in the discard, then resolve its effect (registered as
 * the card's `whenPlayed`). The card reaches the discard BEFORE resolving, so an effect that reads
 * or replays from the discard sees it there rather than in limbo.
 *
 * An event never enters play, so there's no unit to hang its pending choices off. It gets a
 * synthetic `sourceInstanceId` instead — unique per resolution (via `instanceCounter`) so two
 * copies played in one turn can't collide, and deliberately matching no unit, so any effect that
 * looks up its source correctly finds nothing.
 */
function playEvent(state: GameState, handIndex: number): GameState {
  const playerId = state.activePlayer
  const p = state.players[playerId]
  const cardId = p.hand[handIndex]
  const card = cardId ? state.cards[cardId] : undefined
  if (!card || card.type !== 'event') {
    throw new Error(`playEvent: hand index ${handIndex} is not a playable event`)
  }
  // "You may discard a Cunning card from your hand instead of paying this event's cost" (Bamboozle):
  // asked before anything is paid, and not optional when the cost itself can't be paid. The card's
  // `ifYouDo` answers it through `playEventFromHand`.
  const instead = discardForCostIndices(state, playerId, handIndex)
  if (instead.length > 0) {
    return pushChoice(state, {
      kind: 'selectCardThen', id: `${card.id}-instead`, controller: playerId, candidates: instead.map(i => p.hand[i]),
      text: `discard a card instead of paying for ${card.name}`, hookOnDecline: true,
      ...(canAffordFromHand(state, playerId, card) ? { optional: true } : {}),
      then: { cardId: card.id, owner: playerId, step: `insteadOfCost:${handIndex}` },
    })
  }
  const exploit = exploitTerms(state, playerId, card)
  if (exploit) return raiseExploit(state, playerId, card.id, handIndex, exploit)
  return playEventFromHand(state, playerId, handIndex)
}

/**
 * Pay for the event at `handIndex` and play it: with its cost, or by discarding `insteadOf` (a card id
 * among the rest of the hand) where the event allows that (Bamboozle). Nothing is paid either way
 * beyond what is named.
 */
export function playEventFromHand(state: GameState, playerId: PlayerId, handIndex: number, insteadOf?: string): GameState {
  const p = state.players[playerId]
  const card = state.cards[p.hand[handIndex]]
  if (card?.type !== 'event') return state
  if (insteadOf !== undefined) {
    const rest = updatePlayer(state, playerId, { hand: p.hand.filter((_, i) => i !== handIndex) })
    const at = rest.players[playerId].hand.indexOf(insteadOf)
    if (at === -1) return state
    return playEventCard(discardFromHand(rest, playerId, at), playerId, card.id, undefined, [], { ...PLAYED_FROM_HAND, paid: 0 })
  }
  const cost = effectiveCost(state, playerId, card)
  const next = updatePlayer(pay(state, playerId, cost), playerId, { hand: p.hand.filter((_, i) => i !== handIndex) })
  return playEventCard(next, playerId, card.id, undefined, [], { ...PLAYED_FROM_HAND, paid: cost })
}

/** One more unit chosen: the step finishes by itself at its limit, and is offered again otherwise. */
function pickExploit(state: GameState, choice: Extract<PendingChoice, { kind: 'exploit' }>, instanceId: string): GameState {
  const there = choice.fromDiscard
    ? discardUnitPicks(state, choice.controller, choice.maxCost ?? 0).includes(Number(instanceId))
    : choice.resources
      ? Number(instanceId) < state.players[choice.controller].resources.length
      : choice.credit
        ? Number(instanceId) < friendlyCreditTokens(state, choice.controller)
        : choice.droids
          ? unitCostPayers(state, choice.controller).includes(instanceId)
          : state.players[choice.controller].units.some(u => u.instanceId === instanceId)
  if (choice.picks.includes(instanceId) || !there) return pushChoice(state, choice)
  const next = { ...choice, picks: [...choice.picks, instanceId] }
  return next.picks.length >= next.limit ? finishExploit(state, next) : pushChoice(state, next)
}

/**
 * Pay for and play the card an `exploit` step was for. The cost is read first, with the chosen units
 * still in play (step 3 of Play a Card), then they are defeated (or damaged), then it is paid. The
 * defeats' own abilities join the play's batch rather than resolving here (CR 7.5.16.d). A cost that
 * cannot be paid ends the play with nothing paid (CR 6.2, step 4.a), which the moves on offer never
 * allow to happen.
 */
function finishExploit(state: GameState, choice: Extract<PendingChoice, { kind: 'exploit' }>): GameState {
  const owner = choice.controller
  const card = state.cards[choice.cardId]
  const cost = exploitCost(state, choice)
  const inHand = state.players[owner].hand[choice.handIndex] === choice.cardId
  if (!card || !inHand || !exploitAffordable(state, choice)) return state
  const chosen = state.players[owner].units.filter(u => choice.picks.includes(u.instanceId))
  let next = state
  let owed: PendingTrigger[] = []
  let powers: number[] = []
  let borrowed: string[] = []
  if (choice.fromDiscard) {
    // Vernestra Rwoh: the picks are places in the discard pile, and they go on the BOTTOM of the deck
    // (the end of the array) in the order they were chosen. Taken all at once, so the indices the
    // player picked against are still the ones being read. Nothing triggers off the move.
    const from = next.players[owner]
    const at = choice.picks.map(Number)
    borrowed = at.flatMap(i => (from.discard[i] !== undefined ? [from.discard[i]] : []))
    next = updatePlayer(next, owner, {
      discard: from.discard.filter((_, i) => !at.includes(i)),
      deck: [...from.deck, ...borrowed],
    })
  } else if (choice.resources) {
    // Greater Sarlacc: the chosen cards are defeated as ready resources, which triggers nothing.
    next = defeatResources(next, owner, choice.picks.map(Number), { ready: true })
  } else if (choice.credit) {
    // Credit's own rule: defeating it triggers nothing, and it does not reduce ready resources
    // (unlike `resources`, above), since it is a separate currency.
    next = defeatCreditTokens(next, owner, choice.picks.length)
    // "If you defeated a Credit while paying its cost, that unit gains <keywords> for this phase"
    // (Jabba the Hutt): a grant for this very card, which the play below consumes as the unit enters.
    if (choice.creditGrant && choice.picks.length > 0 && card.type === 'unit') {
      next = updatePlayer(next, owner, { nextUnitGrants: [...(next.players[owner].nextUnitGrants ?? []), { cardId: card.id, keywords: choice.creditGrant }] })
    }
  } else if (choice.droids) {
    // Vuutun Palaa: each chosen unit is exhausted to pay 1, as a resource would be.
    for (const u of chosen) next = exhaustUnit(next, u.instanceId)
  } else if (choice.damage === undefined) {
    powers = chosen.map(u => effectivePower(state, u))
    ;({ state: next, owed } = defeatForCost(next, chosen.map(u => u.instanceId)))
  } else {
    for (const u of chosen) next = dealDamageToUnit(next, u.instanceId, choice.damage, { cardId: card.id, controller: owner })
  }
  // Damage resolves what it triggers, which can reach a hand, so the card is found again by id.
  const p = next.players[owner]
  const at = p.hand[choice.handIndex] === choice.cardId ? choice.handIndex : p.hand.indexOf(choice.cardId)
  if (at === -1) return next
  // A step that took Credit tokens or paying units was itself the paying step for this cost. Any
  // other (Exploit, The Marauder) leaves the cost to the door every payment goes through.
  next = choice.credit || choice.droids ? payAsked(next, owner, cost) : pay(next, owner, cost)
  next = updatePlayer(next, owner, { hand: p.hand.filter((_, i) => i !== at) })
  if (card.type === 'event') return playEventCard(next, owner, card.id, undefined, owed, { ...PLAYED_FROM_HAND, paid: cost })
  return checkWin(playUnitCard(next, owner, card.id, undefined, cost, undefined, { owed, powers, ...(borrowed.length > 0 ? { borrowed } : {}) }, PLAYED_FROM_HAND))
}

/**
 * The one door for playing an event: its cost already paid and the card already out of whichever
 * zone it was played from. `playEvent` feeds it from hand, `playFromZone` from the resource zone,
 * the top of a deck, or a hand an ability rather than the Play a Card action is reaching into.
 */
function playEventCard(state: GameState, playerId: PlayerId, cardId: string, cardOwner?: PlayerId, exploitOwed: PendingTrigger[] = [], how: HowPlayed = PLAYED_ELSEWHERE): GameState {
  const card = state.cards[cardId]
  if (card?.type !== 'event') return state
  const p = state.players[playerId]
  // "The next event you play this phase costs less" (Rex): priced into the cost already paid, so
  // spent now.
  const eventGrants = (p.nextUnitGrants ?? []).filter(g => grantMatches(card, g, state, playerId))
  // An event goes to its OWNER's discard pile (CR 1.5.2), which is the player it was played out of
  // when that was not the one playing it. The grants are still the player's own.
  const owner = cardOwner ?? playerId
  let next = updatePlayer(state, playerId, eventGrants.length ? { nextUnitGrants: spendNextUnitGrants(p.nextUnitGrants, eventGrants) } : {})
  // "As an additional cost ... they must deal 2 damage to their base" (Saw Gerrera): paid with the
  // rest of the cost, and dealt by nobody, as every cost a player pays with their own base is.
  const baseCost = enemyPlayBaseDamage(next, playerId, card)
  if (baseCost > 0) {
    const { resolvingSource, ...unattributed } = next
    next = { ...dealDamageToBase(unattributed, playerId, baseCost), ...(resolvingSource ? { resolvingSource } : {}) }
  }
  note(next, { kind: 'discard', owner, cardIds: [card.id] })
  next = updatePlayer(next, owner, { discard: [...next.players[owner].discard, card.id] })
  // After the cost, so Peli Motto's "first non-unit card each phase" counts this one as the first.
  next = recordCardPlayed(next, playerId, card.id)
  const sourceInstanceId = `ev${next.instanceCounter}`
  next = { ...next, instanceCounter: next.instanceCounter + 1 }
  // An event that has lost all abilities (Relentless, Galen Erso) is still played and paid for, and
  // still goes to the discard pile; it just does nothing. Other cards still hear it being played.
  const blanked = playedEventBlanked(next, playerId, owner, card.id)
  next = fireBatch(next, [
    ...exploitOwed,
    ...(blanked ? [] : collectCardTriggers('whenPlayed', card.id, playerId, sourceInstanceId)),
    ...collectPlayCard(next, playerId, card.id, how),
  ])
  return checkWin(next)
}

/** The base damage `playerId`'s opponents' units charge as an additional cost to play `card` (Saw Gerrera). */
function enemyPlayBaseDamage(state: GameState, playerId: PlayerId, card: EngineCard): number {
  let total = 0
  for (const u of state.players[opponentOf(playerId)].units) {
    for (const cid of abilityCardIds(state, u)) total += getCardDefinition(cid)?.enemyPlayBaseDamage?.(state, u, card) ?? 0
  }
  return total
}

/** Take the card at `index` out of the zone a `playCardFrom` played it from. */
function removeFromZone(state: GameState, controller: PlayerId, zone: PlayFromZone, index: number): GameState {
  // Which half of a paired zone the index falls in decides whose pile it names, so the holder is read
  // the same way the zone was listed rather than assumed to be the controller.
  const owner = zoneHolder(state, controller, zone, index)
  const p = state.players[owner]
  const drop = (arr: string[], i: number): string[] => arr.filter((_, n) => n !== i)
  switch (zone) {
    case 'hand': return updatePlayer(state, owner, { hand: drop(p.hand, index) })
    case 'resources':
    case 'opponentResources': return updatePlayer(state, owner, { resources: p.resources.filter((_, i) => i !== index) })
    case 'deckTop':
    case 'opponentDeckTop': return updatePlayer(state, owner, { deck: p.deck.slice(1) })
    case 'discard':
    case 'opponentDiscard': return updatePlayer(state, owner, { discard: drop(p.discard, index) })
    case 'anyDiscard': return updatePlayer(state, owner, {
      discard: drop(p.discard, owner === controller ? index : index - state.players[controller].discard.length),
    })
    case 'handOrDiscard': return index < p.hand.length
      ? updatePlayer(state, owner, { hand: drop(p.hand, index) })
      : updatePlayer(state, owner, { discard: drop(p.discard, index - p.hand.length) })
    case 'handOrAnyDiscard': {
      // Hand and own pile index as `handOrDiscard` does; past them, the opponent's pile.
      const own = state.players[controller]
      if (owner !== controller) return updatePlayer(state, owner, { discard: drop(p.discard, index - own.hand.length - own.discard.length) })
      return index < p.hand.length
        ? updatePlayer(state, owner, { hand: drop(p.hand, index) })
        : updatePlayer(state, owner, { discard: drop(p.discard, index - p.hand.length) })
    }
    case 'handOrResources': return index < p.hand.length
      ? updatePlayer(state, owner, { hand: drop(p.hand, index) })
      : updatePlayer(state, owner, { resources: p.resources.filter((_, i) => i !== index - p.hand.length) })
    case 'captured': {
      // Off the guardian holding it: the zone lists each friendly unit's captured cards in turn.
      let rest = index
      for (const u of state.players[controller].units) {
        const held = u.captured ?? []
        if (rest < held.length) {
          const left = held.filter((_, i) => i !== rest)
          return updatePlayer(state, controller, { units: state.players[controller].units.map(x => (x.instanceId === u.instanceId ? { ...x, captured: left } : x)) })
        }
        rest -= held.length
      }
      return state
    }
  }
}

/**
 * The one door for a play that is not the Play a Card action: pay for the card at `ref`, take it out
 * of `zone`, and hand it to the door for its type, so a card played this way is played in every
 * sense (recorded, When Played fired, unique rule applied).
 *
 * The order is CR 6.2.f's: the cost is paid at step 4, while the card is still in its zone, and the
 * card is put into play at step 5. So a card in its controller's own resource zone helps pay for
 * itself (CR 14.e), and `payCost`'s `prefer` exhausts that card before any other, which costs the
 * player nothing because it is leaving the zone either way.
 */
function playFromZone(state: GameState, controller: PlayerId, zone: PlayFromZone, ref: PlayFromRef, terms: PlayFromTerms, targetInstanceId?: string, tail?: PlayFromTail): GameState {
  const card = state.cards[ref.cardId]
  if (!card || zoneCards(state, controller, zone)[ref.index] !== ref.cardId) return state // the zone moved under us
  const host = targetInstanceId ? findUnit(state, targetInstanceId)?.unit : undefined
  const cost = playFromCost(state, controller, card, terms, host)
  if (cost > playFromBudget(state, controller)) return state
  // Playing a card does not transfer ownership (CR 1.5.2): out of somebody else's pile or resource
  // zone it stays theirs, which is what decides where it goes when it next leaves play. Read before
  // the card is removed, since the zone is what says who owns it.
  const cardOwner = zoneCardOwner(state, controller, zone, ref.index)
  // Where it came from, which "when you play a card from your resources" (Bail Organa) and "if you
  // play this unit from your hand" (Millennium Falcon) hear.
  const handSize = state.players[controller].hand.length
  const inHand = zone === 'hand' || ((zone === 'handOrResources' || zone === 'handOrDiscard' || zone === 'handOrAnyDiscard') && ref.index < handSize)
  const inResources = zone === 'resources' || zone === 'opponentResources' || (zone === 'handOrResources' && ref.index >= handSize)
  const how: HowPlayed = { from: inHand ? 'hand' : inResources ? 'resources' : 'other', ...(tail?.usingSmuggle ? { smuggle: true } : {}), paid: cost }

  let next = pay(state, controller, cost, selfPayingResource(state, controller, zone, ref.index))
  // "The next card you play using Plot" (Chancellor Palpatine) is this one, whatever its type.
  if (terms.plot) {
    const plotGrants = (next.players[controller].nextUnitGrants ?? []).filter(g => g.viaPlot)
    if (plotGrants.length > 0) next = updatePlayer(next, controller, { nextUnitGrants: spendNextUnitGrants(next.players[controller].nextUnitGrants, plotGrants) })
  }
  next = removeFromZone(next, controller, zone, ref.index)
  // "Replace it with the top card of your deck" (Smuggle, Plot, The Armorer, LAW_066): CR 14.g puts
  // the replacement in as the card enters play, so it is there BEFORE the play's reactions fire and
  // they resolve after the ability has finished, as they would for any ability. CR 1.7.7 puts the
  // replacement in facedown and exhausted.
  if (tail?.resourceTop) next = resourceTopOfDeck(next, tail.resourceTop)

  // A Pilot played using Piloting is played as an upgrade, through the same door as one from hand.
  if (terms.piloting) return playUpgradeCardOnto(next, controller, card.id, targetInstanceId, cardOwner, how, true)
  if (card.type === 'unit') {
    // `playUnitCard` names the new unit from the counter it is about to consume, so this is its id,
    // and the tail's "it" (damage, tokens, the delayed defeat) needs no target pick.
    const playedId = `u${next.instanceCounter}`
    next = checkWin(playUnitCard(next, controller, card.id, tail?.entersReady === true, cost, cardOwner, undefined, how))
    if (next.winner !== null) return next
    return applyPlayedUnitTail(next, controller, playedId, tail)
  }
  if (card.type === 'upgrade') {
    next = playUpgradeCardOnto(next, controller, card.id, targetInstanceId, cardOwner, how)
    // "At the start of the next regroup phase, defeat it" where "it" is the UPGRADE (Salvaged
    // Materials): the effect names the card and the host it went onto, since a pile can hold two
    // copies and only the one just played is doomed.
    if (tail?.delay && tail.sourceCardId && targetInstanceId && next.winner === null) {
      next = addDelayedEffect(next, { cardId: tail.sourceCardId, when: tail.delay, owner: controller, unitId: targetInstanceId, upgradeCardId: card.id })
    }
    return next
  }
  return playEventCard(next, controller, card.id, cardOwner, [], how)
}

/**
 * The part of a play's tail that is about the unit it just put into play: "it enters play ready" is
 * handled in the play itself (the unit has to arrive ready), but damage, tokens and "defeat it at
 * the start of the next regroup phase" all land on a unit that now exists.
 */
function applyPlayedUnitTail(state: GameState, controller: PlayerId, playedId: string, tail?: PlayFromTail): GameState {
  if (!tail || !findUnit(state, playedId)) return state
  let next = state
  for (const tokenId of new Set(tail.tokens ?? [])) {
    next = giveTokens(next, playedId, tokenId, tail.tokens!.filter(t => t === tokenId).length, controller)
  }
  if (tail.delay && tail.sourceCardId) {
    next = addDelayedEffect(next, { cardId: tail.sourceCardId, when: tail.delay, owner: controller, unitId: playedId })
  }
  if (tail.damageIt) {
    const source = tail.sourceCardId ? { cardId: tail.sourceCardId, controller } : undefined
    next = checkWin(dealDamageToUnit(next, playedId, tail.damageIt, source))
  }
  return next
}

/**
 * Take a standing "for this phase, you may play that card from <a> discard pile" permission.
 *
 * The permission is what is new here; the play is not. It goes through `playFromZone` exactly as a
 * `playCardFrom` does, with the grant standing in as the play's terms, so the cost rules, the
 * ownership rule and the three type doors are all the same ones. The grant is spent whether or not
 * the play went through, because a permission that failed its own affordability re-check is inert
 * and would otherwise sit in the move list for the rest of the phase.
 */
function takeDiscardPlayGrant(state: GameState, grantIndex: number, targetInstanceId?: string): GameState {
  const grant = (state.discardPlayGrants ?? [])[grantIndex]
  if (!grant || grant.player !== state.activePlayer) return state
  const found = grantZoneRef(state, grant)
  if (!found) return dropDiscardPlayGrant(state, grantIndex)
  const played = playFromZone(state, grant.player, found.zone, found.ref, grant, targetInstanceId, { tokens: grant.tokens })
  return dropDiscardPlayGrant(played, grantIndex)
}

/**
 * Use the "Action:" the card at `discardIndex` of the active player's discard pile has there, which
 * plays that card out of the pile, paying its cost (`CardDefinition.discardAction`). Its condition is
 * re-read here, since it is the ability's and not the play's.
 */
function useDiscardAction(state: GameState, discardIndex: number, targetInstanceId?: string): GameState {
  const owner = state.activePlayer
  const cardId = state.players[owner].discard[discardIndex]
  const ability = cardId ? getCardDefinition(cardId)?.discardAction : undefined
  if (!ability?.usable(state, owner)) throw new Error(`useDiscardAction: discard ${discardIndex} has no usable action`)
  return playFromZone(state, owner, 'discard', { index: discardIndex, cardId }, {}, targetInstanceId)
}

/**
 * Take Smuggle (CR 14): play the resource the action names for the smuggle cost of the Smuggle it
 * names (printed, or `granted` by Tech), replaced with the top card of the deck. Unlike a
 * `DiscardPlayGrant` there is no standing record to spend: the card's terms are read fresh, exactly
 * as `smuggleMoves` (legalMoves.ts) just read them to offer this move.
 *
 * An additional cost on the bracket ("deal 4 damage to a friendly unit", First Light) is paid first,
 * on the unit the action names, as the exploit step's damage is. `costDelta` is an ability's
 * discount on the play (Lando Calrissian).
 */
function takeSmuggle(state: GameState, playerId: PlayerId, action: Extract<Action, { type: 'smuggle' }>, costDelta = 0): GameState {
  const cardId = state.players[playerId].resources[action.resourceIndex]?.cardId
  const term = cardId ? smuggleTerms(state, playerId, cardId).find(t => (t.granted === true) === (action.granted === true)) : undefined
  if (!cardId || !term) return state
  let next = state
  const payers = smuggleCostUnits(state, playerId, cardId, term)
  if (payers !== undefined) {
    if (!action.costUnitId || !payers.includes(action.costUnitId)) return state
    next = dealDamageToUnit(next, action.costUnitId, getCardDefinition(cardId)!.smuggleDamagesFriendly!, { cardId, controller: playerId })
    if (next.winner !== null) return next
  }
  // Damage resolves what it triggers, so the card is found again rather than trusted to its index.
  const zone = next.players[playerId].resources
  const index = zone[action.resourceIndex]?.cardId === cardId ? action.resourceIndex : zone.findIndex(r => r.cardId === cardId)
  if (index === -1) return next
  const terms: PlayFromTerms = { altCost: term, ...(costDelta !== 0 ? { costDelta } : {}) }
  return playFromZone(next, playerId, 'resources', { index, cardId }, terms, action.targetInstanceId, { resourceTop: playerId, usingSmuggle: true })
}

/** What a `playCardFrom` does once its card is in play, or its event has resolved. */
function runPlayFromTail(state: GameState, choice: Extract<PendingChoice, { kind: 'playCardFrom' | 'attachPlayedCard' }>, played: PlayFromRef): GameState {
  const tail = choice.then
  if (!tail) return state
  let next = state
  if (tail.mayResourceFromHand && next.players[choice.controller].hand.length > 0) {
    next = pushChoice(next, { kind: 'mayResourceFromHand', id: `${choice.id}-res`, controller: choice.controller })
  }
  // "Play each unit revealed this way for free (one at a time)": the rest of the same candidates,
  // re-indexed against the zone the play just shortened.
  // The re-offer fires from EITHER step: a unit's or an event's play finishes at the pick, an
  // upgrade's at the attach, and "one at a time" has to carry on after both (Kylo Ren, Dathomiri
  // Magicks). `candidates` travels to the attach step so this can re-index it there too.
  if (tail.again && choice.candidates) {
    // "Up to 3" (Dathomiri Magicks) spends one of its plays here; "each" (Endless Legions) is
    // uncapped and carries no limit to spend.
    const left = tail.againLimit === undefined ? undefined : tail.againLimit - 1
    const rest = choice.candidates
      .filter(c => c.index !== played.index || c.cardId !== played.cardId)
      .map(c => ({ ...c, index: c.index > played.index ? c.index - 1 : c.index }))
      .filter(c => zoneCards(next, choice.controller, choice.zone)[c.index] === c.cardId)
    if (rest.length > 0 && left !== 0) {
      next = pushChoice(next, {
        kind: 'playCardFrom', id: choice.id, controller: choice.controller, zone: choice.zone,
        candidates: rest, optional: true,
        ...(choice.free ? { free: true } : {}), ...(choice.costDelta ? { costDelta: choice.costDelta } : {}),
        ...(choice.traitCostDelta ? { traitCostDelta: choice.traitCostDelta } : {}),
        ...(choice.waive ? { waive: choice.waive } : {}), ...(choice.targetUnits ? { targetUnits: choice.targetUnits } : {}),
        ...(choice.plot ? { plot: true } : {}),
        then: { ...tail, ...(left === undefined ? {} : { againLimit: left }) },
      })
    }
  }
  if (tail.ifYouDo) next = resumeAbility(next, tail.ifYouDo)
  return next
}

/**
 * Strip an attack's transient grants once the attack that used them is done: Support's lent keywords,
 * Improvised Identity's lent abilities, any lasting effect made for that one attack ("+2/+0 for
 * this attack"), and the record of which unit is attacking. One expiry point for all of it, so a
 * card's text decides the duration and nothing else has to remember to clean up.
 *
 * A unit that only an expiring +HP buff kept alive is defeated by the same state-based check the
 * regroup expiry runs, for the same reason.
 */
function clearAttackGrants(state: GameState): GameState {
  let next = state
  if (next.attackingInstanceId !== undefined) {
    next = { ...next }
    delete next.attackingInstanceId
  }
  for (const id of ['player', 'opponent'] as PlayerId[]) {
    const units = next.players[id].units
    if (units.some(u => u.grantedKeywords || u.grantedAbilityCardIds)) {
      next = updatePlayer(next, id, {
        units: units.map(u => (u.grantedKeywords || u.grantedAbilityCardIds ? { ...u, grantedKeywords: undefined, grantedAbilityCardIds: undefined } : u)),
      })
    }
  }
  const expiring = (next.lastingEffects ?? []).filter(e => e.untilEndOfAttack)
  if (expiring.length > 0) {
    const kept = next.lastingEffects!.filter(e => !e.untilEndOfAttack)
    next = { ...next, lastingEffects: kept.length > 0 ? kept : undefined }
    if (expiring.some(e => (e.hp ?? 0) > 0)) next = sweepUnitDefeats(next)
  }
  return next
}

/**
 * The attack is over: strip its grants, and hand back the batch it was made from (`holdTriggers`),
 * which carries on from here. A choice still open (the Ambush offer this attack is answering, or one
 * the attack raised) stops that drain as it stops any other, and whoever answers it resumes the batch.
 */
function endAttack(state: GameState, attackerId: string): GameState {
  const cleared = clearAttackGrants(state)
  const released = releaseTriggers(cleared, attackerId)
  return released === cleared || released.winner !== null ? released : drainTriggers(released)
}

/** Grant a unit the full abilities (keywords + triggered) of `cardId` for one attack
 *  (Improvised Identity). Cleared by `clearAttackGrants` after the attack. */
function grantAbilityCard(state: GameState, attackerId: string, cardId: string): GameState {
  const playerId = state.activePlayer
  return updatePlayer(state, playerId, {
    units: state.players[playerId].units.map(u => (u.instanceId === attackerId ? { ...u, grantedAbilityCardIds: [cardId] } : u)),
  })
}

/**
 * Resume once a choice resolves. While others remain, hand to the right
 * decider — the active player finishes their own simultaneous choices first (they
 * order them), then control passes to the other side. When the queue drains,
 * round-start `whenReadies` choices resume the action phase with the initiative
 * holder; mid-turn choices pass the turn as normal.
 */
function resumeAfterChoice(state: GameState, resolved: PendingChoice): GameState {
  if (hasPendingChoices(state)) {
    const activeHasMore = state.pendingChoices!.some(c => c.controller === state.activePlayer)
    return activeHasMore ? state : { ...state, activePlayer: opponentOf(state.activePlayer) }
  }
  // A trigger's own choice has been answered, so the batch it belongs to carries on (CR 7.6.12). Only
  // when that drains completely does the turn logic below apply.
  if ((state.pendingTriggers ?? []).length > 0) {
    const drained = drainTriggers(state)
    if (hasPendingChoices(drained) || (drained.pendingTriggers ?? []).length > 0) return drained
    state = drained
  }
  // Everything has drained, so a handed-over choice (Sabine, an opponent's On Attack pick, a
  // prevention offer) returns control to the player whose action it was. Consumed here, before any
  // exit below, because a marker that outlives its choices is read by the NEXT choice to drain,
  // which would restore the wrong player and give the other side two actions in a row.
  if (state.pendingResumeActive !== undefined) {
    state = { ...state, activePlayer: state.pendingResumeActive, pendingResumeActive: undefined }
  }
  // A combat suspended for an On Defense choice resumes once the queue drains.
  if (state.pendingAttack) return resumePendingAttack(state)
  // Regroup choices are resolved before anyone resources, and resourcing starts with the
  // initiative holder — `advanceTurn` below is action-phase logic and would hand the turn to the
  // wrong side here (or worse, re-enter regroup).
  // The draw step, held back for "when the regroup phase starts" choices, comes once they are answered.
  // So does the ready step, held back for a ready limit's choices (Count Dooku).
  if (state.phase === 'regroup') {
    if (state.pendingReadyStep) return finishReadyStep(state)
    return state.pendingRegroupDraw ? regroupDraw(state) : { ...state, activePlayer: state.initiative }
  }
  // The action phase's opening choices are answered: play begins with the initiative holder.
  if (state.pendingRoundStart) return { ...state, pendingRoundStart: undefined, activePlayer: state.initiative }
  // A "when you take the initiative" choice: complete the deferred turn transition.
  if (state.pendingInitiativeEndsPhase !== undefined) {
    const cleared = { ...state, pendingInitiativeEndsPhase: undefined }
    return state.pendingInitiativeEndsPhase ? enterRegroup(cleared) : advanceTurn(resetPasses(cleared))
  }
  if (resolved.kind === 'payOrExhaust' && resolved.resumeAtInitiative) {
    return { ...state, activePlayer: state.initiative }
  }
  return advanceTurn(resetPasses(state))
}

/** A `multiPick`'s closing attack, once its picks are over (Hotshot Maneuver). Nothing when it names none. */
function multiPickAttack(state: GameState, choice: PendingChoice & { kind: 'multiPick' }): GameState {
  if (!choice.thenAttackWith) return state
  return offerAttack(state, choice.controller, `${choice.id}-attack`, { attacker: { only: [choice.thenAttackWith] } })
}

/**
 * Hotshot Maneuver, once the friendly unit is chosen: "For each of its On Attack abilities, deal 2
 * damage to a different enemy unit. Then, attack with the chosen unit." The abilities are counted as
 * the dispatcher would collect them, so an upgrade's or a granted On Attack counts too.
 */
function hotshotManeuver(state: GameState, owner: PlayerId, unitId: string, choiceId: string): GameState {
  const unit = findUnit(state, unitId)?.unit
  if (!unit) return state
  const count = collectUnitTriggers(state, 'onAttack', unit, owner).length
  const targets = state.players[opponentOf(owner)].units.map(u => u.instanceId)
  if (count > 0 && targets.length > 0) {
    return pushChoice(state, { kind: 'multiPick', id: `${choiceId}-damage`, controller: owner, targets, spec: { mode: 'dealEach', amount: 2, remaining: count }, thenAttackWith: unitId })
  }
  return offerAttack(state, owner, `${choiceId}-attack`, { attacker: { only: [unitId] } })
}

/**
 * The "if you do …" tail of a `mayDamage`, run only when the damage actually landed.
 * Split out because a prevention offer defers the damage into its own choice, which runs this on
 * the declined branch — prevented damage was never dealt, so no tail fires.
 */
function mayDamageFollowUps(state: GameState, choice: PendingChoice & { kind: 'mayDamage' }, targetInstanceId: string): GameState {
  let next = state
  // "If it's defeated this way, …" — Imposing Scout Walker rewards its own unit.
  if (choice.rewardIfDefeated && !findUnit(next, targetInstanceId)) {
    const reward = choice.rewardIfDefeated
    if ('instanceId' in reward) {
      next = giveTokens(next, reward.instanceId, TOKEN_ADVANTAGE, reward.count, choice.controller)
    } else {
      // Justifier: give Advantage to a chosen unit.
      const targets = [...next.players.player.units, ...next.players.opponent.units].map(u => u.instanceId)
      if (targets.length > 0) next = pushChoice(next, { kind: 'mayGiveTokens', id: choice.id, controller: choice.controller, token: TOKEN_ADVANTAGE, count: reward.chooseAdvantage, targets, optional: false })
    }
  }
  // 8D8: "if you do, search the top N of your deck for a unit, reveal it, and draw it."
  if (choice.thenSearchDraw) {
    const owner = choice.controller
    const depth = searchCount(next, owner, choice.thenSearchDraw)
    const revealed = next.players[owner].deck.slice(0, depth)
    const eligibleIndices = revealed.flatMap((cardId, i) => (next.cards[cardId]?.type === 'unit' ? [i] : []))
    // Revealed even with no unit among them (#413); acknowledging bottoms them all.
    if (revealed.length > 0) {
      next = pushChoice(next, { kind: 'searchDraw', id: `${choice.id}-search`, controller: owner, revealed, eligibleIndices })
    }
  }
  return next
}

/** Resume a combat suspended by an On Attack / On Defense choice: restore the
 *  attacker as active, run the remaining stages from where it paused, then pass the turn
 *  (unless a later stage suspended again or won the game). */
function resumePendingAttack(state: GameState): GameState {
  const pa = state.pendingAttack!
  const next = runAttackStages(
    { ...state, pendingAttack: undefined, activePlayer: pa.activePlayer },
    pa.attackerId,
    pa.target,
    pa.stage,
    pa.viaAmbush,
    { preventAsked: pa.preventAsked, prevented: pa.prevented, defenderStrikesFirst: pa.defenderStrikesFirst, secondDefenderId: pa.secondDefenderId, takeOverAsked: pa.takeOverAsked },
  )
  return next.winner !== null || hasPendingChoices(next) ? next : advanceTurn(resetPasses(next))
}

/** Decline a pending choice. Pay-or-exhaust leaves the unit exhausted, and so does Ambush unless the
 *  unit enters ready on its own (`staysReady`); Support and may-play do nothing. `choiceId` picks one of several. */
/**
 * Rhydonium Detonation: "Each player may return a non-leader unit to its owner's hand. Then, defeat
 * all non-leader units." Both saves are offered at once because they are independent, so the wipe
 * fires on whichever offer is answered last — accepted or declined.
 */
function wipeNonLeadersWhenDone(state: GameState): GameState {
  if ((state.pendingChoices ?? []).some(c => c.kind === 'selectUnitToReturn' && c.thenWipeNonLeaders)) return state
  const doomed = [...state.players.player.units, ...state.players.opponent.units].filter(u => !u.isLeader)
  return doomed.length > 0 ? defeatUnits(state, doomed.map(u => u.instanceId)) : state
}

function resolveSkip(state: GameState, choiceId?: string): GameState {
  const choice = choiceId ? findChoice(state, choiceId) : activeChoice(state)
  if (!choice) throw new Error('skipTrigger: no pending choice')
  let next = removeChoice(state, choice.id)
  if (choice.kind === 'payOrExhaust' && choice.orReturn) {
    next = returnUnitToHand(next, choice.unitId)
  } else if ((choice.kind === 'ambush' && !choice.staysReady) || choice.kind === 'payOrExhaust') {
    next = updatePlayer(next, choice.controller, {
      units: next.players[choice.controller].units.map(u => (u.instanceId === choice.unitId ? { ...u, exhausted: true } : u)),
    })
  }
  // "If you don't, deal 2 damage to your base" (Warrior of Clan Ordo, disclose #603): the decline
  // is the condition, offered only here since `disclose` never offers this move once a pick exists.
  if (choice.kind === 'disclose') {
    if (choice.onDecline?.damageOwnBase) next = dealDamageToBase(next, choice.controller, choice.onDecline.damageOwnBase)
    // Ebon Hawk: declining one aspect still offers the other, so its `then` runs either way.
    if (choice.hookOnDecline && choice.then) next = runIfYouDo(next, choice.then, { disclosed: [] })
  }
  // "Play a card using Smuggle ... Defeat a resource you own and control" (Lando Calrissian): offered
  // as a decline only when nothing can be played any more, and the rest of the ability still happens.
  if (choice.kind === 'playUsingSmuggle' && choice.then) next = runIfYouDo(next, choice.then)
  // "If you don't, you may discard it" (Improvise): the decline is the condition, so this is the
  // only branch that offers it. The card is still on top, having never left the deck.
  if (choice.kind === 'playCardFrom' && choice.then?.elseMayDiscardTop) {
    const top = next.players[choice.controller].deck[0]
    if (top !== undefined) {
      next = pushChoice(next, { kind: 'mayDiscardTop', id: `${choice.id}-bin`, controller: choice.controller, deck: choice.controller, cardId: top })
    }
  }
  // Admiral Ackbar / Eye of Sion: stopping returns the still-held revealed cards to the deck bottom.
  // Reforge's search holds its window out of the deck the same way, and used to have no branch
  // here at all, so passing on it silently DELETED up to 8 cards from the deck.
  if (choice.kind === 'searchPlayFree' || choice.kind === 'searchPlayUpgrade') {
    next = updatePlayer(next, choice.controller, { deck: [...next.players[choice.controller].deck, ...choice.revealed] })
  }
  // A reveal that matched nothing (#413): the cards were only looked at, never taken out of the
  // deck, so acknowledging moves them from the top to the bottom.
  if (choice.kind === 'searchDraw') {
    // A "up to N" re-offer holds its window OUT of the deck, so stopping appends the leftovers
    // rather than rotating the top — rotating would bottom cards that are no longer there.
    if (choice.held) {
      next = updatePlayer(next, choice.controller, { deck: [...next.players[choice.controller].deck, ...choice.revealed] })
    } else if (choice.discardRest) {
      next = discardCards(next, choice.controller, 'deck', choice.revealed.map((_, i) => i))
    } else {
      next = bottomTopCards(next, choice.controller, choice.revealed.length)
    }
    if (choice.then) next = runIfYouDo(next, choice.then)
  }
  // Hotshot Maneuver: the attack follows the damage picks however they ended.
  if (choice.kind === 'multiPick') next = multiPickAttack(next, choice)
  // Exploit's Done: pay for and play the card with the units chosen so far.
  if (choice.kind === 'exploit') next = finishExploit(next, choice)
  // Qi'ra: her look is view-only, so Done is the only way to answer it — and the naming it leads
  // into still has to follow, exactly as it does when a discard was taken.
  if (choice.kind === 'lookAtHand' && choice.thenNameCard) {
    next = pushChoice(next, { kind: 'nameCard', id: `${choice.id}-name`, controller: choice.controller, unitId: choice.thenNameCard.unitId, surcharge: choice.thenNameCard.surcharge })
  }
  // Rhydonium Detonation: declining the save does not call off the wipe.
  if (choice.kind === 'selectUnitToReturn' && choice.thenWipeNonLeaders) {
    next = wipeNonLeadersWhenDone(next)
  }
  // Improvised Identity revealed no ground unit to discard: its cards stay where they are (the card
  // says nothing about bottoming them), and the optional attack it gates still follows.
  if (choice.kind === 'search') {
    next = pushChoice(next, { kind: 'mayAttack', id: choice.unitId, controller: choice.controller, unitId: choice.unitId })
  }
  // Enoch: stopping grants the discount for the damage dealt to your base so far.
  if (choice.kind === 'dealOwnBaseForDiscount') {
    next = grantEnochDiscount(next, choice.controller, choice.dealt)
  }
  // Redemption: stopping deals what was healed so far.
  if (choice.kind === 'distributeHealing') next = finishHealing(next, choice.damageUnit, choice.healed)
  // AAT Incinerator: the ability goes on once its picks stop.
  if ((choice.kind === 'selectUnitThen' || choice.kind === 'selectCardThen' || choice.kind === 'selectUpgradeThen') && choice.hookOnDecline) next = runIfYouDo(next, choice.then)
  if (choice.kind === 'playUnitFromHand' && choice.thenDefeat) next = defeatUnits(next, choice.thenDefeat)
  // Clone declining to copy anything still enters play, as itself.
  if (choice.kind === 'enterAsCopy') next = resumeHeldPlay(next, choice, undefined)
  if (choice.kind === 'mayPayThen' && choice.declineStep !== undefined) next = runIfYouDo(next, { ...choice.then, step: choice.declineStep })
  // Elzar Mann: stopping early still triggers the follow-up, sized to what was distributed.
  if (choice.kind === 'distributeTokens') {
    next = finishDistribution(next, choice, choice.total - choice.remaining)
  }
  // Vice Admiral Rampart declined: the upgrade is defeated after all, with no second offer.
  if (choice.kind === 'mayDefeatInstead') next = defeatBaseUpgrade(next, choice.baseOwner, choice.upgradeCardId, false)
  // The Mandalorian: declining to prevent lets the damage through. Combat damage is applied
  // by the resumed attack; ability damage was deferred into this choice, so it lands here — along
  // with the "if you do …" tail of whatever was dealing it.
  if (choice.kind === 'mayPreventDamage' && !choice.combat) {
    const found = findUnit(next, choice.targetId)
    if (found) {
      next = applyUnitDamage(next, found.owner, new Map([[choice.targetId, choice.amount]]), false, {}, choice.source)
      next = checkWin(next)
      if (next.winner !== null) return next
      if (choice.followUp?.kind === 'mayDamage') next = mayDamageFollowUps(next, choice.followUp, choice.targetId)
    }
  }
  // Syril Karn: declining to discard lets the damage through.
  if (choice.kind === 'discardOrDamage') {
    next = dealDamageToUnit(next, choice.targetInstanceId, choice.amount, choice.source)
    next = checkWin(next)
    if (next.winner !== null) return next
  }
  return resumeAfterChoice(next, choice)
}

/** Accept a pending "may…" choice — pay the cost / play the card / search. */
function resolveAccept(state: GameState, choiceId: string, targetInstanceId?: string, deckIndex?: number, optionIndex?: number, baseTarget?: PlayerId, handIndex?: number, cardName?: string, traitName?: string): GameState {
  const choice = findChoice(state, choiceId)
  if (!choice) throw new Error(`acceptChoice: no choice ${choiceId}`)
  let next = removeChoice(state, choice.id)
  switch (choice.kind) {
    case 'exploit': {
      // A unit by instance id, or a resource (Greater Sarlacc) / a discard-pile card (Vernestra Rwoh)
      // by its index in that pile.
      const byIndex = choice.resources || choice.fromDiscard || choice.credit
      const pickedId = byIndex ? (optionIndex === undefined ? undefined : String(optionIndex)) : targetInstanceId
      if (pickedId !== undefined) next = pickExploit(next, choice, pickedId)
      if (next.winner !== null) return next
      break
    }
    case 'payOrExhaust':
      // Pay the cost; the unit simply stays ready (no exhaust).
      next = pay(next, choice.controller, choice.cost)
      break
    case 'discardOrDamage':
      // Syril Karn: discarding pays the cost that cancels the damage — it never lands.
      if (handIndex !== undefined) next = discardFromHand(next, choice.controller, handIndex)
      break
    case 'mayPlayTopFree': {
      next = playTopCardFree(next, choice.controller, choice.cardId, targetInstanceId)
      next = checkWin(next)
      if (next.winner !== null) return next
      break
    }
    case 'mayDamageExhaust':
      // DDC Defender: deal 1 to a chosen unit in the arena and exhaust it.
      if (targetInstanceId) {
        next = dealDamageToUnit(next, targetInstanceId, 1)
        next = exhaustUnit(next, targetInstanceId)
        next = checkWin(next)
        if (next.winner !== null) return next
      }
      break
    case 'mayDamage':
      // Optional targeted damage, e.g. Cad Bane's On Attack.
      if (targetInstanceId) {
        const pending = next.pendingChoices?.length ?? 0
        next = dealDamageToUnit(next, targetInstanceId, choice.amount, choice.source, choice)
        // A prevention offer means the damage hasn't been dealt yet — it lands only if the
        // offer is declined, and the "if you do …" tail runs there, not here.
        if ((next.pendingChoices?.length ?? 0) > pending) break
        next = checkWin(next)
        if (next.winner !== null) return next
        next = mayDamageFollowUps(next, choice, targetInstanceId)
      }
      break
    case 'chooseDiscardFate': {
      // Trask Walker: 0 = bottom the card and heal; 1 = return it to hand.
      const owner = choice.controller
      const p = next.players[owner]
      const idx = p.discard.indexOf(choice.cardId)
      if (idx === -1) break
      const discard = p.discard.filter((_, i) => i !== idx)
      if ((optionIndex ?? 0) === 0) {
        next = updatePlayer(next, owner, { discard, deck: [...p.deck, choice.cardId] })
        next = healBase(next, owner, choice.heal)
      } else {
        next = updatePlayer(next, owner, { discard, hand: [...p.hand, choice.cardId] })
      }
      break
    }
    case 'selectPair': {
      // First accept records the friendly pick; the second applies `mode` to both.
      if (!targetInstanceId) break
      if (choice.chosenFriendly === undefined) {
        next = pushChoice(next, { ...choice, chosenFriendly: targetInstanceId })
        break
      }
      const pair = [choice.chosenFriendly, targetInstanceId]
      if (choice.mode === 'exhaust') {
        for (const id of pair) next = exhaustUnit(next, id)
      } else {
        for (const id of pair) next = defeatUnit(next, id)
        next = checkWin(next)
        if (next.winner !== null) return next
      }
      // Diplomatic Pageantry: "if you do, give 2 Advantage tokens to a friendly unit".
      if (choice.thenAdvantage) {
        const targets = next.players[choice.controller].units.map(u => u.instanceId)
        if (targets.length > 0) {
          next = pushChoice(next, { kind: 'mayGiveTokens', id: `${choice.id}-adv`, controller: choice.controller, token: TOKEN_ADVANTAGE, count: choice.thenAdvantage, targets, optional: false })
        }
      }
      break
    }
    case 'selectUpgradeToReturn': {
      // Jabba the Hutt: the upgrade goes to ITS OWNER's hand — only your own comes back to you,
      // and only then may you replay it for free.
      const pick = choice.candidates[optionIndex ?? 0]
      if (!pick) break
      const upgradeOwner = upgradeAt(next, pick.unitId, pick.upgradeIndex)?.owner
      // A token is defeated rather than returned (#401), so it never reaches a hand and must not
      // be offered for free replay: the card does not exist to replay.
      const wasToken = next.cards[pick.cardId]?.type === 'token'
      next = returnUpgradeToHand(next, pick.unitId, pick.upgradeIndex)
      if (choice.thenShield) {
        // Full of Surprises: "Give a Shield token to a unit" — a separate effect, any unit.
        const targets = inPlayUnits(next).map(u => u.instanceId)
        if (targets.length > 0) {
          next = pushChoice(next, { kind: 'mayGiveTokens', id: `${choice.id}-shield`, controller: choice.controller, token: TOKEN_SHIELD, count: 1, targets, optional: false })
        }
        break
      }
      if (choice.replayFree && upgradeOwner === choice.controller && !wasToken) {
        const restriction = getCardDefinition(pick.cardId)?.attachRestriction
        const targets = inPlayUnits(next).filter(u => !restriction || restriction(next, u, choice.controller)).map(u => u.instanceId)
        if (targets.length > 0) {
          next = pushChoice(next, { kind: 'mayPlayUpgradeFree', id: `${choice.id}-free`, controller: choice.controller, cardId: pick.cardId, targets })
        }
      }
      break
    }
    case 'mayPlayUpgradeFree': {
      // Jabba the Hutt: play the just-returned upgrade on a chosen unit, paying nothing. Playing it free
      // is still playing it, so it goes through the same door as an ordinary upgrade play.
      if (!targetInstanceId) break
      const handIdx = next.players[choice.controller].hand.indexOf(choice.cardId)
      if (handIdx === -1) break
      next = playUpgradeOnto(next, choice.controller, handIdx, targetInstanceId)
      break
    }
    case 'mayPayExhaustArena': {
      // Jod Na Nawood: pay the cost, then exhaust every unit in the chosen arena, both sides.
      const arena = (optionIndex ?? 0) === 0 ? 'ground' : 'space'
      next = pay(next, choice.controller, choice.cost)
      for (const u of inPlayUnits(next)) {
        if (u.arena === arena) next = exhaustUnit(next, u.instanceId)
      }
      break
    }
    case 'revealUnitFromHand': {
      // Queen Soruna: the revealed card's cost selects the units that can be damaged.
      // Revealing is public information only — the card stays in hand.
      if (handIndex === undefined) break
      const revealed = next.players[choice.controller].hand[handIndex]
      const cost = next.cards[revealed]?.cost
      if (cost === undefined) break
      const unitTargets = inPlayUnits(next).filter(u => next.cards[u.cardId]?.cost === cost).map(u => u.instanceId)
      if (unitTargets.length > 0) {
        next = pushChoice(next, { kind: 'selectDamageTarget', id: `${choice.id}-dmg`, controller: choice.controller, amount: choice.amount, unitTargets, baseTargets: [] })
      }
      next = revealedFromHand(next, choice.controller, [revealed])
      break
    }
    case 'damageAnyBases': {
      // Rancor Keeper: 1 damage to a chosen base, then re-offer the bases not yet hit.
      if (baseTarget) {
        next = choice.heal ? healBase(next, baseTarget, choice.amount, choice.controller) : dealDamageToBase(next, baseTarget, choice.amount, choice.source)
        next = checkWin(next)
        if (next.winner !== null) return next
        const remaining = choice.remaining.filter(b => b !== baseTarget)
        if (remaining.length > 0) next = pushChoice(next, { ...choice, remaining })
      }
      break
    }
    case 'mayPreventDamage': {
      // The Mandalorian: pay the preventer's own cost (defeat a Shield), then cancel the damage.
      // Queen Amidala's price is a unit the player picks, answered by `targetInstanceId`.
      if (choice.costTargets && !(targetInstanceId && choice.costTargets.includes(targetInstanceId))) {
        throw new Error(`acceptChoice: ${choice.id} needs one of ${choice.costTargets.join(', ')}`)
      }
      const preventer = findUnit(next, choice.preventerId)
      if (preventer) {
        for (const cardId of abilityCardIds(next, preventer.unit)) {
          const pay = getCardDefinition(cardId)?.payPreventionCost
          if (pay) { next = pay(next, preventer.unit, targetInstanceId); break }
        }
      }
      // Combat damage is applied later, by the resumed attack — record the cancellation for it.
      // Ability damage was deferred into this choice, so cancelling means simply never applying it.
      if (choice.combat && next.pendingAttack) {
        next = { ...next, pendingAttack: { ...next.pendingAttack, prevented: [...(next.pendingAttack.prevented ?? []), choice.targetId] } }
      }
      break
    }
    case 'mayDefeatInstead':
      // Vice Admiral Rampart goes in the upgrade's place, and the upgrade stays on the base. If he has
      // left play meanwhile the replacement cannot be performed, so the upgrade goes (CR 7.7.5c).
      next = findUnit(next, choice.unitId)
        ? defeatUnit(next, choice.unitId)
        : defeatBaseUpgrade(next, choice.baseOwner, choice.upgradeCardId, false)
      break
    case 'mayCapture': {
      // Bothan-5: move the card out of the discard and under the capturing unit. It's the unit's
      // own owner's discard it came from, so the captured card's owner is the same `owner`.
      const owner = choice.controller
      const p = next.players[owner]
      const idx = p.discard.indexOf(choice.cardId)
      if (idx === -1) break
      next = appendCaptured(
        updatePlayer(next, owner, { discard: p.discard.filter((_, i) => i !== idx) }),
        { kind: 'unit', instanceId: choice.unitId },
        { cardId: choice.cardId, owner },
      )
      if (choice.markUsed) next = markAbilityUsed(next, owner, choice.markUsed.instanceId, choice.markUsed.key)
      break
    }
    case 'maySelfDamageShield': {
      // Cobb Vanth: pay 2 damage to himself to shield the unit that just entered play.
      next = dealDamageToUnit(next, choice.selfId, choice.amount)
      next = giveToken(next, choice.targetId, TOKEN_SHIELD, choice.controller)
      next = checkWin(next)
      if (next.winner !== null) return next
      break
    }
    case 'mayCreateToken': {
      // Gar Saxon: create the token unit(s) and record the once-each-round use.
      next = createTokenUnits(next, choice.controller, choice.token, choice.count)
      if (choice.markUsed) {
        const { instanceId, key } = choice.markUsed
        next = updatePlayer(next, choice.controller, {
          units: next.players[choice.controller].units.map(u =>
            u.instanceId === instanceId ? { ...u, usedAbilities: [...(u.usedAbilities ?? []), key] } : u,
          ),
        })
      }
      break
    }
    case 'mayAdvantageEach':
      // Emperor Palpatine: give the chosen unit an Advantage token per other friendly unit.
      if (targetInstanceId) {
        const others = next.players[choice.controller].units.filter(u => u.instanceId !== targetInstanceId).length
        next = giveTokens(next, targetInstanceId, TOKEN_ADVANTAGE, others, choice.controller)
      }
      break
    case 'mayExhaustLeaderForAdvantage': {
      // Greef Karga front: exhaust the leader to give the just-played or just-created unit an Advantage token.
      if (leaderCanExhaust(next, choice.controller)) {
        next = exhaustLeader(next, choice.controller)
        next = giveToken(next, choice.unitId, TOKEN_ADVANTAGE, choice.controller)
      }
      break
    }
    case 'mayLastingBuff':
      // Optional "this phase" buff, e.g. Baylan's On Attack: grant the chosen unit the buff.
      if (targetInstanceId) {
        // The Student Guides the Master: +1 per friendly unit with strictly less power than the pick.
        let power = choice.power
        if (choice.powerPerWeakerFriendly) {
          const picked = findUnit(next, targetInstanceId)
          const mine = picked ? effectivePower(next, picked.unit) : 0
          power = next.players[choice.controller].units.filter(u => u.instanceId !== targetInstanceId && effectivePower(next, u) < mine).length
        }
        next = addLastingEffect(next, { targetInstanceId, power, hp: choice.hp, keywords: choice.keywords })
        // Prime Minister Almec: the comparison uses the buffed unit's power, so it follows the buff.
        const strong = choice.thenExhaustWeakerEnemiesInArena ? findUnit(next, targetInstanceId) : undefined
        if (strong) {
          const bar = effectivePower(next, strong.unit)
          for (const e of next.players[opponentOf(choice.controller)].units) {
            if (e.arena === strong.unit.arena && effectivePower(next, e) < bar) next = exhaustUnit(next, e.instanceId)
          }
        }
        // T-6 Shuttle: "you may attack with that unit" — only meaningful for a ready unit
        // we control (the buff itself may target any unit).
        const buffed = findUnit(next, targetInstanceId)
        if (choice.thenMayAttack && buffed && buffed.owner === choice.controller && !buffed.unit.exhausted) {
          next = pushChoice(next, { kind: 'mayAttack', id: `${choice.id}-attack`, controller: choice.controller, unitId: targetInstanceId })
        }
      }
      break
    case 'mayGiveAdvantage':
      // Ezra deployed: give the chosen unit an Advantage token, no cost.
      if (targetInstanceId) next = giveToken(next, targetInstanceId, TOKEN_ADVANTAGE, choice.controller)
      break
    case 'mayGiveTokens':
      // Give `count` of a token to the chosen unit — Attendant Navigator, Anakin, Trexler.
      if (targetInstanceId) next = giveTokens(next, targetInstanceId, choice.token, choice.count, choice.controller)
      // Mislead's second sentence: a separate "give a unit -3/-0", with a target of its own.
      if (choice.thenBuff) {
        const targets = inPlayUnits(next).map(u => u.instanceId)
        if (targets.length > 0) {
          next = pushChoice(next, { kind: 'mayLastingBuff', id: `${choice.id}-buff`, controller: choice.controller, targets, power: choice.thenBuff.power, hp: choice.thenBuff.hp, optional: false })
        }
      }
      break
    case 'mayExhaustLeaderGiveAdvantage': {
      // Ezra front: exhaust the leader to give the chosen unit an Advantage token.
      if (targetInstanceId && leaderCanExhaust(next, choice.controller)) {
        next = exhaustLeader(next, choice.controller)
        next = giveToken(next, targetInstanceId, TOKEN_ADVANTAGE, choice.controller)
      }
      break
    }
    case 'mayExhaustLeaderExhaustUnit': {
      // Shin Hati front: exhaust the leader to exhaust the chosen unit.
      if (targetInstanceId && leaderCanExhaust(next, choice.controller)) {
        next = exhaustLeader(next, choice.controller)
        next = exhaustUnit(next, targetInstanceId)
      }
      break
    }
    case 'mayExhaustUnit':
      // Shin Hati deployed: exhaust the chosen unit (no leader cost); mark the once-per-round use.
      if (targetInstanceId) {
        next = exhaustUnit(next, targetInstanceId)
        if (choice.markUsed) next = markAbilityUsed(next, choice.controller, choice.markUsed.instanceId, choice.markUsed.key)
        // Accelerate Our Plans: "if you do, attack with another unit".
        if (choice.thenAttackWithAnother) {
          next = offerAttack(next, choice.controller, `${choice.id}-attack`, { attacker: { exclude: [targetInstanceId] }, grantCardId: choice.thenAttackWithAnother.grantCardId })
        }
      }
      break
    case 'chooseTriggerOrder': {
      // Records WHICH SIDE resolves its batch first and nothing else; the dispatcher takes it from
      // there. Option 0 is us, option 1 is them. `pendingResumeActive` remembers the actor so the turn
      // returns to them once the whole batch drains, which is the path an interjected choice uses.
      const first = (optionIndex ?? 0) === 1 ? opponentOf(choice.controller) : choice.controller
      // Scoped to the layer being asked about, so a nested batch re-asks rather than inheriting this.
      const layer = (next.pendingTriggers ?? []).reduce((max, t) => Math.max(max, t.layer), 0)
      next = { ...next, triggerTurn: { side: first, layer }, activePlayer: first }
      if (first !== choice.controller && next.pendingResumeActive === undefined) {
        next = { ...next, pendingResumeActive: choice.controller }
      }
      break
    }
    case 'chooseNextTrigger': {
      // CR 7.6.9: the picked ability goes to the front, and the drain resolves it next.
      const pick = choice.candidates[optionIndex ?? 0]
      if (pick) next = pickNextTrigger(next, pick.triggerId)
      break
    }
    case 'chooseOne': {
      // Choose-one/modal: apply the picked option's effect (Sloane's arena buff).
      const opt = choice.options[optionIndex ?? 0]
      if (opt?.kind === 'arenaLastingBuff') {
        for (const owner of ['player', 'opponent'] as PlayerId[]) {
          for (const u of next.players[owner].units) {
            if (u.arena === opt.arena) next = addLastingEffect(next, { targetInstanceId: u.instanceId, power: opt.power, hp: opt.hp, keywords: opt.keywords })
          }
        }
      }
      break
    }
    case 'selectUpgradeToDefeat': {
      // Vane: defeat the chosen upgrade (card or token). Vane then chooses where 2 damage
      // lands (`then`); Clan Vizsla Soldier just defeats it, with no follow-up.
      const pick = choice.candidates[optionIndex ?? 0]
      if (pick) {
        next = defeatUpgradeAt(next, pick.unitId, pick.upgradeIndex)
        // Pegasus Tri-Wing: "if you do, ready this unit".
        if (choice.thenReadyUnit) next = readyUnit(next, choice.thenReadyUnit)
        // Exploit Advantage: "if you do, draw 2 cards".
        if (choice.thenDraw) next = drawCards(next, choice.controller, choice.thenDraw)
        // Reforge: dig for a replacement upgrade that can attach to the same unit.
        const search = choice.thenSearchUpgrade
        const host = search ? findUnit(next, pick.unitId) : undefined
        if (search && host) {
          const owner = choice.controller
          const revealed = next.players[owner].deck.slice(0, searchCount(next, owner, search.depth))
          const eligibleIndices = revealed.flatMap((cardId, i) => {
            const c = next.cards[cardId]
            if (c?.type !== 'upgrade') return []
            const restriction = getCardDefinition(cardId)?.attachRestriction
            return !restriction || restriction(next, host.unit, owner) ? [i] : []
          })
          // Raised even with no attachable upgrade among them (#413), so the player sees the window.
          next = updatePlayer(
            pushChoice(next, { kind: 'searchPlayUpgrade', id: `${choice.id}-reforge`, controller: owner, unitId: pick.unitId, revealed, eligibleIndices, discount: search.discount }),
            owner,
            { deck: next.players[owner].deck.slice(revealed.length) }, // held out until the choice resolves
          )
        }
        const spec = choice.then
        if (spec) {
          const inPlay = new Set([...next.players.player.units, ...next.players.opponent.units].map(u => u.instanceId))
          next = pushChoice(next, {
            kind: 'selectDamageTarget',
            id: `${choice.id}-dmg`,
            controller: choice.controller,
            amount: spec.amount,
            unitTargets: spec.unitTargets.filter(id => inPlay.has(id)), // a target may have left play
            baseTargets: spec.baseTargets,
          })
        }
      }
      break
    }
    case 'selectDamageTarget': {
      // Deal the chosen amount to the picked base or unit.
      if (baseTarget) next = dealDamageToBase(next, baseTarget, choice.amount, choice.source)
      else if (targetInstanceId) next = dealDamageToUnit(next, targetInstanceId, choice.amount, choice.source)
      if (baseTarget && choice.thenBaseOwnerDraws) next = drawCards(next, baseTarget, 1)
      if (targetInstanceId && choice.thenReadyIt) next = readyUnit(next, targetInstanceId)
      if (targetInstanceId && choice.thenAttackWithIt && findUnit(next, targetInstanceId)?.owner === choice.controller) {
        next = offerAttack(next, choice.controller, `${choice.id}-attack`, { attacker: { only: [targetInstanceId] } })
      }
      // "…Heal N damage from your base": the card's second sentence, held back so the target is
      // chosen first (Grassroots Resistance).
      if (choice.thenHealBase) next = healBase(next, choice.controller, choice.thenHealBase)
      // "If it's a Clone, ready it" (Remove the Chip) — only if the damage left it standing.
      if (choice.thenReadyIfTrait && targetInstanceId) {
        const hit = findUnit(next, targetInstanceId)
        if (hit && unitHasTrait(next, hit.unit, choice.thenReadyIfTrait)) next = readyUnit(next, targetInstanceId)
      }
      // A second damage pick: "and 1 damage to another enemy unit" (I'll Cover For You), or "you may
      // deal damage equal to the number of damaged enemy units" (Backed by Black Sun) — an amount
      // that can only be counted once the first hit has landed.
      if (choice.thenDamage) {
        const tail = choice.thenDamage
        const enemy = opponentOf(choice.controller)
        const amount = tail.perDamagedEnemy ? next.players[enemy].units.filter(u => u.damage > 0).length : tail.amount ?? 0
        const pool = tail.scope === 'anotherEnemy'
          ? next.players[enemy].units.filter(u => u.instanceId !== targetInstanceId)
          : inPlayUnits(next)
        if (amount > 0 && pool.length > 0) {
          next = pushChoice(next, {
            kind: 'selectDamageTarget', id: `${choice.id}-again`, controller: choice.controller,
            amount, unitTargets: pool.map(u => u.instanceId), baseTargets: [], optional: tail.optional,
          })
        }
      }
      next = checkWin(next)
      if (next.winner !== null) return next
      break
    }
    case 'mayExhaustLeaderHealUnit': {
      // Luke front: exhaust the leader to heal the attacker.
      if (leaderCanExhaust(next, choice.controller)) {
        next = exhaustLeader(next, choice.controller)
        next = healUnit(next, choice.unitId, choice.amount)
      }
      break
    }
    case 'selectHealTarget':
      // Luke deployed: heal the chosen unit or your base.
      if (baseTarget) next = healBase(next, baseTarget, choice.amount, choice.controller)
      else if (targetInstanceId) {
        next = healUnit(next, targetInstanceId, choice.amount)
        // "…and give a Shield token to it" (Perserverance) — the same unit, one effect.
        if (choice.thenShield) next = giveToken(next, targetInstanceId, TOKEN_SHIELD, choice.controller)
      }
      break
    case 'selectUnitToExhaust':
      // Fennec's additional cost: exhaust the chosen unit, then the play-from-hand step.
      if (targetInstanceId) {
        next = exhaustUnit(next, targetInstanceId)
        const candidates = affordableHandUnits(next, choice.controller, 0, choice.then.costDelta)
        if (candidates.length > 0) {
          next = pushChoice(next, { kind: 'playUnitFromHand', id: `${choice.id}-play`, controller: choice.controller, candidates, costDelta: choice.then.costDelta, entersReady: choice.then.entersReady })
        }
      }
      break
    case 'mayPayToDraw': {
      // Mandalorian: optionally pay the cost, then draw. `cost` 0 = a free "may draw".
      next = pay(next, choice.controller, choice.cost)
      const handBefore = next.players[choice.controller].hand.length
      next = drawCards(next, choice.controller, choice.draw)
      // Mos Espa Watermonger: "if you do, discard a card" — only when a card was actually drawn.
      const drew = next.players[choice.controller].hand.length - handBefore
      if (choice.thenDiscard && drew > 0) {
        // Same id as its parent, so the stamper reads it as pre-existing: carry the source over.
        next = pushChoice(next, { kind: 'selectDiscard', id: choice.id, controller: choice.controller, count: Math.min(choice.thenDiscard, next.players[choice.controller].hand.length), source: choice.source })
      }
      break
    }
    case 'selectDiscard': {
      // Discard the chosen hand card, then re-offer until `count` are discarded.
      if (handIndex !== undefined) {
        const discardedId = next.players[choice.controller].hand[handIndex]
        next = discardFromHand(next, choice.controller, handIndex)
        const remaining = choice.count - 1
        if (remaining > 0 && next.players[choice.controller].hand.length > 0) {
          next = pushChoice(next, { ...choice, count: remaining })
        } else if (choice.then && discardedId !== undefined) {
          if ('distributeDamageTo' in choice.then) {
            // Ninth Sister: "deal damage equal to its cost divided among any units".
            const amount = next.cards[discardedId]?.cost ?? 0
            const targets = [...next.players.player.units, ...next.players.opponent.units].map(u => u.instanceId)
            if (amount > 0 && targets.length > 0) {
              next = pushChoice(next, { kind: 'distributeDamage', id: choice.id, controller: choice.then.distributeDamageTo, remaining: amount, total: amount, targets })
            }
          } else if ('ifYouDo' in choice.then) {
            next = runIfYouDo(next, choice.then.ifYouDo, { cardChosen: discardedId })
          } else if ('buffUnit' in choice.then) {
            // Razor Crest: "if you do, this unit gets +power/+hp for this attack".
            next = addLastingEffect(next, { targetInstanceId: choice.then.buffUnit, power: choice.then.power, hp: choice.then.hp, untilEndOfAttack: true })
          } else if ('exhaustUnit' in choice.then) {
            // Mayor's Majordomo: the discard was a COST — now exhaust a unit.
            const targets = inPlayUnits(next).map(u => u.instanceId)
            if (targets.length > 0) next = pushChoice(next, { kind: 'mayExhaustUnit', id: `${choice.id}-exh`, controller: choice.controller, targets })
          } else if ('buffFor' in choice.then) {
            // Kouhun Assassination: the OPPONENT answered this discard, and the debuff that follows
            // is the caster's pick, so the follow-up choice changes hands.
            const spec = choice.then
            const targets = inPlayUnits(next).filter(u => !spec.nonVehicleOnly || !unitHasTrait(next, u, 'Vehicle')).map(u => u.instanceId)
            if (targets.length > 0) {
              next = pushChoice(next, { kind: 'mayLastingBuff', id: `${choice.id}-buff`, controller: spec.buffFor, targets, power: spec.power, hp: spec.hp, optional: false })
            }
          } else {
            // Qi'ra: "if you do, deal N damage to a unit". Reckless Sacrifice narrows the targets to
            // units costing more than the card just discarded.
            const floor = choice.then.costlierThanDiscard ? next.cards[discardedId]?.cost ?? 0 : undefined
            const targets = inPlayUnits(next)
              .filter(u => floor === undefined || (next.cards[u.cardId]?.cost ?? 0) > floor)
              .map(u => u.instanceId)
            if (targets.length > 0) next = pushChoice(next, { kind: 'mayDamage', id: choice.id, controller: choice.controller, unitId: choice.id, targets, amount: choice.then.dealDamage, optional: false })
          }
        }
      }
      break
    }
    case 'maySelfDamageHealBase': {
      // Leia Organa: deal `selfDamage` to this unit, then heal `healBase` from your base.
      next = dealDamageToUnit(next, choice.unitId, choice.selfDamage)
      next = checkWin(next)
      if (next.winner !== null) return next
      next = healBase(next, choice.controller, choice.healBase)
      break
    }
    case 'mayExhaustLeaderBuffSelf': {
      // Mando's N-1: exhaust your leader, then buff this unit for the attack that raised the choice.
      // The one leader-exhaust cost raised by a UNIT, so the leader may well be deployed (#577).
      if (leaderCanExhaust(next, choice.controller)) {
        next = exhaustLeader(next, choice.controller)
        next = addLastingEffect(next, { targetInstanceId: choice.unitId, power: choice.power, hp: choice.hp, untilEndOfAttack: true })
      }
      break
    }
    case 'distributeDamage': {
      // Ninth Sister: spend one point of the pool onto the chosen unit, then re-offer the
      // rest against the still-living units. skipTrigger (Done) ends it early — the whole thing is optional.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        // A unit's first point carries any "plus 1" (Ty Yorrick), since the division is one instance per unit.
        const boosted = choice.boosted ?? []
        // Named as the source, so a unit that deals the divided damage (Hold Them Off) is the dealer.
        next = dealDamageToUnit(next, targetInstanceId, 1, choice.source, undefined, !boosted.includes(targetInstanceId))
        next = checkWin(next)
        if (next.winner !== null) return next
        const remaining = choice.remaining - 1
        // Re-offer within the restriction the card set when it first raised the choice (an arena,
        // "other units", enemies only, ...): narrow the existing `targets`, don't recompute a fresh
        // pool from every unit in play, which would forget that restriction from the second point on.
        const targets = choice.targets.filter(id => { const f = findUnit(next, id); return f !== undefined && !isDoomed(next, f.unit) })
        if (remaining > 0 && targets.length > 0) {
          next = pushChoice(next, { ...choice, remaining, targets, boosted: [...boosted, targetInstanceId] })
        }
      }
      break
    }
    case 'distributeHealing': {
      // Redemption: heal one point, then re-offer against what is still damaged, or finish.
      let healedNow = 0
      if (targetInstanceId && choice.unitTargets.includes(targetInstanceId)) {
        const before = findUnit(next, targetInstanceId)?.unit.damage ?? 0
        next = healUnit(next, targetInstanceId, 1)
        healedNow = before - (findUnit(next, targetInstanceId)?.unit.damage ?? 0)
      } else if (baseTarget && choice.baseTargets.includes(baseTarget)) {
        const before = next.players[baseTarget].base.damage
        next = healBase(next, baseTarget, 1, choice.controller)
        healedNow = before - next.players[baseTarget].base.damage
      }
      const healed = choice.healed + healedNow
      const remaining = choice.remaining - 1
      const pickedUnit = choice.oneUnit && targetInstanceId ? [targetInstanceId] : choice.unitTargets
      const unitTargets = pickedUnit.filter(id => (findUnit(next, id)?.unit.damage ?? 0) > 0)
      const baseTargets = choice.oneUnit ? [] : choice.baseTargets.filter(b => next.players[b].base.damage > 0)
      next = remaining > 0 && unitTargets.length + baseTargets.length > 0
        ? pushChoice(next, { ...choice, remaining, healed, unitTargets, baseTargets })
        : finishHealing(next, choice.damageUnit, healed)
      break
    }
    case 'distributeIndirectDamage': {
      // Assign one point at a time to a unit or the target player's own base — mandatory until the
      // whole amount is spent (nobody may decline to absorb indirect damage), unlike `distributeHealing`.
      // `boosted` skips re-adding `indirectDamageBonus`/`abilityDamageBonus` past the first point: the
      // total already carries it, once, for the whole instance.
      let hitUnit: string | undefined
      let hitBase = false
      if (targetInstanceId && choice.unitTargets.includes(targetInstanceId)) {
        next = dealDamageToUnit(next, targetInstanceId, 1, choice.source, undefined, !choice.boosted)
        hitUnit = targetInstanceId
      } else if (baseTarget === choice.targetPlayer) {
        next = dealDamageToBase(next, baseTarget, 1, choice.source, undefined, !choice.boosted)
        hitBase = true
      }
      next = checkWin(next)
      if (next.winner !== null) return next
      if (hitUnit !== undefined || hitBase) {
        const remaining = choice.remaining - 1
        const unitsDamaged = hitUnit ? [...(choice.unitsDamaged ?? []), hitUnit] : (choice.unitsDamaged ?? [])
        const baseDamaged = choice.baseDamaged === true || hitBase
        // The base never leaves play, so it alone guarantees this can always finish even once every
        // unit on that side is defeated.
        const unitTargets = next.players[choice.targetPlayer].units.filter(u => !isDoomed(next, u)).map(u => u.instanceId)
        next = remaining > 0
          ? pushChoice(next, { ...choice, remaining, boosted: true, unitTargets, unitsDamaged, baseDamaged })
          : finishIndirectDamage(next, choice.then, unitsDamaged, baseDamaged)
      }
      break
    }
    case 'distributeTokens': {
      // Helgait: give one token to the chosen friendly unit, then re-offer the rest.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        next = giveToken(next, targetInstanceId, choice.token, choice.controller)
        const remaining = choice.remaining - 1
        // A unit a Weakness token has just taken to 0 HP is still on the board until this action's
        // state-based sweep, but it is already doomed, so it is not offered again.
        const pool = choice.anyUnit ? inPlayUnits(next) : next.players[choice.controller].units
        const targets = pool.filter(u => !isDoomed(next, u)).map(u => u.instanceId).filter(id => id !== choice.exclude)
        if (remaining > 0 && targets.length > 0) {
          next = pushChoice(next, { ...choice, remaining, targets })
        } else {
          next = finishDistribution(next, choice, choice.total - remaining)
        }
      }
      break
    }
    case 'dealOwnBaseForDiscount': {
      // Enoch: deal 1 to your own base; at `max` (or on Done, see resolveSkip) grant the discount.
      next = dealDamageToBase(next, choice.controller, 1)
      next = checkWin(next)
      if (next.winner !== null) return next
      const dealt = choice.dealt + 1
      if (dealt < choice.max) next = pushChoice(next, { kind: 'dealOwnBaseForDiscount', id: choice.id, controller: choice.controller, dealt, max: choice.max })
      else next = grantEnochDiscount(next, choice.controller, dealt)
      break
    }
    case 'selectFriendlyUnit':
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) next = hotshotManeuver(next, choice.controller, targetInstanceId, choice.id)
      break
    case 'mayPayThen': {
      // The cost first, then the rest of the ability. Revealing an event is its own cost: the card
      // stays in hand. "Use the Force" uses the Force instead of paying resources, which "When you use
      // the Force" hears once the rest of the ability has resolved.
      const rest = (s: GameState): GameState =>
        runIfYouDo(choice.damageSelf && choice.then.sourceInstanceId ? dealDamageToUnit(s, choice.then.sourceInstanceId, choice.damageSelf) : s, choice.then)
      next = choice.useForce
        ? forceUse(next, choice.controller, rest)
        : rest(pay(next, choice.controller, choice.cost))
      if (choice.revealEvent) {
        const shown = next.players[choice.controller].hand.find(id => next.cards[id]?.type === 'event')
        if (shown) next = revealedFromHand(next, choice.controller, [shown])
      }
      break
    }
    case 'mayCollectBounty': {
      const before = next
      next = runBountyCollection(next, choice.cardId, choice.abilityIndex, choice.controller, choice.sourceInstanceId, choice.ctx)
      next = checkWin(next)
      if (next.winner !== null) return next
      // Announce the collection like any other resolved ability (#710), so SHD_010 Bossk's back can
      // hear it and run the SAME Bounty again through `runAbilitiesAgain` — reusing #704's
      // `whenAbilityUsed`/`usesAt`/`offerUseAgain` idiom rather than a parallel mechanism. Built here
      // rather than in `usedAbilityOf` because collecting a Bounty is answered as a choice, not run
      // through `runOne`, which is exactly why that generic path excludes `point === 'bounty'`.
      if (next !== before) {
        const used: UsedAbility = {
          controller: choice.controller, point: 'bounty', cardId: choice.cardId, abilityIndex: choice.abilityIndex,
          ...(choice.sourceInstanceId ? { sourceInstanceId: choice.sourceInstanceId } : {}),
          ...(choice.ctx ? { ctx: choice.ctx } : {}),
        }
        next = fireBatch(next, collectAbilityUsed(next, used))
        next = checkWin(next)
        if (next.winner !== null) return next
      }
      break
    }
    case 'selectUnitThen':
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) next = runIfYouDo(next, choice.then, { targetInstanceId })
      break
    case 'choosePlayerThen':
      next = runIfYouDo(next, choice.then, { playerChosen: (optionIndex ?? 0) === 1 ? choice.controller : opponentOf(choice.controller) })
      break
    case 'selectCardThen': {
      const pick = choice.candidates[optionIndex ?? -1]
      if (pick !== undefined) next = runIfYouDo(next, choice.then, { cardChosen: pick, optionIndex })
      break
    }
    case 'enterAsCopy': {
      // Clone: the held play resumes, entering as a copy of the chosen unit's card.
      const copied = targetInstanceId && choice.targets.includes(targetInstanceId) ? findUnit(next, targetInstanceId)?.unit : undefined
      next = resumeHeldPlay(next, choice, copied?.cardId)
      break
    }
    case 'chooseArenaThen':
      next = runIfYouDo(next, choice.then, { arenaChosen: (optionIndex ?? 0) === 1 ? 'space' : 'ground' })
      break
    case 'disclose': {
      // A card at a time (legalMoves keeps every offered pick completable); no `handIndex` is Done,
      // offered only once `need` is covered.
      if (handIndex !== undefined) {
        if (!choice.picks.includes(handIndex)) next = pushChoice(next, { ...choice, picks: [...choice.picks, handIndex] })
      } else {
        const hand = next.players[choice.controller].hand
        const disclosed = choice.picks.flatMap(i => (hand[i] !== undefined ? [hand[i]] : []))
        if (choice.then) next = runIfYouDo(next, choice.then, { disclosed })
        // Disclosing is revealing cards from a hand, all at once: one reveal for the whole disclose.
        next = revealedFromHand(next, choice.controller, disclosed)
      }
      break
    }
    case 'selectUpgradeThen': {
      const pick = choice.candidates[optionIndex ?? 0]
      if (pick) next = runIfYouDo(next, choice.then, { upgradeChosen: pick })
      break
    }
    case 'selectHandCardThen':
      if (handIndex !== undefined && choice.handIndices.includes(handIndex)) {
        next = runIfYouDo(next, choice.then, { handIndex, cardChosen: next.players[choice.controller].hand[handIndex] })
      }
      break
    case 'selectUnitToReady':
      // Galvanized Leap: ready the chosen unit.
      if (targetInstanceId) next = readyUnit(next, targetInstanceId)
      // Chaotic Diversion: "if you do, it can't attack your base or units you control for this phase".
      if (targetInstanceId && choice.thenCannotAttack) next = addLastingEffect(next, { targetInstanceId, cannotAttack: true })
      // "Deal 3 damage to a unit" as the card's own second sentence, with its own target (Fervor).
      if (choice.thenDamage) {
        const targets = inPlayUnits(next).map(u => u.instanceId)
        if (targets.length > 0) {
          next = pushChoice(next, { kind: 'selectDamageTarget', id: `${choice.id}-dmg`, controller: choice.controller, amount: choice.thenDamage.amount, unitTargets: targets, baseTargets: [] })
        }
      }
      break
    case 'selectUnitToSteal': {
      // Rehabilitation: debuff the unit for the phase, then move it across exactly as it stands —
      // same damage, upgrades and ready state — recording who still owns the card.
      const found = targetInstanceId ? findUnit(next, targetInstanceId) : undefined
      if (!found || found.owner === choice.controller) break
      if (choice.power !== undefined || choice.hp !== undefined) {
        next = addLastingEffect(next, { targetInstanceId: found.unit.instanceId, power: choice.power, hp: choice.hp })
      }
      next = takeControlOfUnit(next, found.owner, choice.controller, found.unit.instanceId)
      break
    }
    case 'chooseMode': {
      // "Choose one:" — the card decided which modes were available; run the one picked.
      const mode = choice.modes[optionIndex ?? 0]
      next = choice.then
        ? runIfYouDo(next, { ...choice.then, step: mode }, { optionIndex })
        : applyChosenMode(next, choice.controller, mode, choice.id)
      break
    }
    case 'searchPlayUpgrade': {
      // Reforge: play the chosen revealed upgrade on the unit, paying its cost less the discount;
      // whatever wasn't taken goes to the bottom of the deck first, so its arrival sees a whole deck.
      const owner = choice.controller
      const idx = deckIndex
      const cardId = idx !== undefined ? choice.revealed[idx] : undefined
      const card = cardId ? next.cards[cardId] : undefined
      const host = findUnit(next, choice.unitId)
      if (card && cardId && host && idx !== undefined && choice.eligibleIndices.includes(idx)) {
        const cost = Math.max(0, effectiveCost(next, owner, card, host.unit) - choice.discount)
        next = pay(next, owner, cost)
        next = updatePlayer(next, owner, { deck: [...next.players[owner].deck, ...choice.revealed.filter((_, i) => i !== idx)] })
        next = playUpgradeCardOnto(next, owner, cardId, choice.unitId, undefined, { ...PLAYED_ELSEWHERE, paid: cost })
      } else {
        next = updatePlayer(next, owner, { deck: [...next.players[owner].deck, ...choice.revealed] })
      }
      break
    }
    case 'selectArenaToGrant': {
      // Treacherous Minefield: hand the carrier card's abilities to every unit in the chosen arena
      // for the phase. Applied to the units there NOW — one arriving later doesn't pick it up.
      const arena = (optionIndex ?? 0) === 0 ? 'ground' : 'space'
      for (const u of inPlayUnits(next).filter(x => x.arena === arena)) {
        next = addLastingEffect(next, { targetInstanceId: u.instanceId, abilityCardIds: [choice.grantCardId] })
      }
      break
    }
    case 'chooseNumber': {
      if (choice.then !== 'senseThroughTheForce') {
        next = runIfYouDo(next, choice.then, { optionIndex: optionIndex ?? 0 })
        break
      }
      // Sense Through the Force: the named number rides along on the search that follows.
      const owner = choice.controller
      const guessedCost = optionIndex ?? 0
      const revealed = next.players[owner].deck.slice(0, searchCount(next, owner, 5))
      const eligibleIndices = revealed.map((_, i) => i) // "search for a card" — any card qualifies
      // Only an empty deck reveals nothing; with cards there is always something to show (#413).
      if (revealed.length > 0) {
        next = pushChoice(next, { kind: 'searchDraw', id: `${choice.id}-search`, controller: owner, revealed, eligibleIndices, guessedCost })
      }
      break
    }
    case 'selectDistributeSource': {
      // Hold Them Off: the chosen unit's power becomes a pool spread among units in its own arena.
      const src = targetInstanceId ? findUnit(next, targetInstanceId) : undefined
      if (!src) break
      const total = effectivePower(next, src.unit)
      const targets = inPlayUnits(next).filter(u => u.arena === src.unit.arena).map(u => u.instanceId)
      if (total > 0 && targets.length > 0) {
        // "That unit deals damage": the pool is the chosen unit's damage, not the event's.
        next = pushChoice(next, { kind: 'distributeDamage', id: `${choice.id}-dist`, controller: choice.controller, remaining: total, total, targets, source: { cardId: src.unit.cardId, controller: src.owner, instanceId: src.unit.instanceId } })
      }
      break
    }
    case 'selectUnitToReturn': {
      // Far Far Away's second half: return the chosen unit to its owner's hand.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        // Read the arena BEFORE it leaves play: "each other enemy unit in the same arena" (Watch
        // This) is scoped by where the returned unit was standing.
        const arena = findUnit(next, targetInstanceId)?.unit.arena
        next = returnUnitToHand(next, targetInstanceId)
        if (choice.thenExhaustOtherEnemiesInArena && arena !== undefined) {
          for (const u of next.players[opponentOf(choice.controller)].units) {
            if (u.arena === arena) next = exhaustUnit(next, u.instanceId)
          }
        }
      }
      // Rhydonium Detonation: the wipe follows once neither player is still being offered a save.
      if (choice.thenWipeNonLeaders) next = wipeNonLeadersWhenDone(next)
      break
    }
    case 'returnFriendlyUnit': {
      // Return the chosen unit to hand, then the card's follow-up: Purrgil Ultra deals its cost as
      // damage; Far Far Away bounces an enemy non-leader in turn.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        const found = findUnit(next, targetInstanceId)
        const cost = found ? next.cards[found.unit.cardId]?.cost ?? 0 : 0
        next = returnUnitToHand(next, targetInstanceId)
        if (choice.then === 'returnEnemyUnit') {
          const enemy = opponentOf(choice.controller)
          const targets = next.players[enemy].units.filter(u => !u.isLeader).map(u => u.instanceId)
          if (targets.length > 0) next = pushChoice(next, { kind: 'selectUnitToReturn', id: `${choice.id}-enemy`, controller: choice.controller, targets })
          break
        }
        const targets = [...next.players.player.units, ...next.players.opponent.units].map(u => u.instanceId)
        if (cost > 0 && targets.length > 0) {
          next = pushChoice(next, { kind: 'mayDamage', id: choice.id, controller: choice.controller, unitId: choice.id, targets, amount: cost, optional: false })
        }
      }
      break
    }
    case 'peekTopDiscard': {
      // Reanimated Night Trooper (#388): choosing a deck reveals its top card — raise the
      // follow-up choice rather than discarding immediately, so "look, then decide" is a real
      // two-step interaction instead of a blind discard.
      if (baseTarget) {
        const p = next.players[baseTarget]
        if (p.deck.length > 0) next = pushChoice(next, { kind: 'mayDiscardTop', id: choice.id, controller: choice.controller, deck: baseTarget, cardId: p.deck[0] })
      }
      break
    }
    case 'mayDiscardTop': {
      // The revealed card is discarded (or, on decline via skipTrigger, simply left in place).
      next = discardCards(next, choice.deck, 'deck', [0])
      break
    }
    case 'lookAtHand': {
      // Remnant Lookouts: discard the chosen card from the target's hand; if `thenDraw`, they draw.
      if (choice.mayDiscard && handIndex !== undefined) {
        const discarded = next.players[choice.target].hand[handIndex]
        next = discardFromHand(next, choice.target, handIndex)
        if (choice.thenDraw) next = drawCards(next, choice.target, 1)
        // The rest of the ability, told which card went (Mother Talzin).
        if (choice.then && discarded !== undefined) next = runIfYouDo(next, choice.then, { cardChosen: discarded })
      }
      // Qi'ra looks first and names afterwards, so the naming waits for the look to be answered.
      if (choice.thenNameCard) {
        next = pushChoice(next, { kind: 'nameCard', id: `${choice.id}-name`, controller: choice.controller, unitId: choice.thenNameCard.unitId, surcharge: choice.thenNameCard.surcharge })
      }
      break
    }
    case 'selectFromDiscard': {
      // Moff Gideon: return the chosen discard-pile card to hand.
      const cardId = choice.candidates[optionIndex ?? 0]
      if (cardId === undefined) break
      // Trask Walker instead picks a fate for the card.
      if (choice.then === 'discardFate') {
        next = pushChoice(next, { kind: 'chooseDiscardFate', id: `${choice.id}-fate`, controller: choice.controller, cardId, heal: 3 })
        break
      }
      const owner = choice.owners?.[optionIndex ?? 0] ?? choice.controller
      next = choice.toDeckBottom ? moveCardFromDiscardToDeckBottom(next, owner, cardId) : returnCardFromDiscardToHand(next, owner, cardId)
      // Only an IfYouDo can reach here: the `'discardFate'` case already broke out above.
      if (choice.then) next = runIfYouDo(next, choice.then, { cardChosen: cardId })
      break
    }
    case 'searchDraw': {
      // Clan Wren Loyalist: draw the chosen revealed card; put the other revealed cards on
      // the bottom of the deck (revealed order — the "random order" is immaterial hidden info here).
      if (deckIndex !== undefined && deckIndex < choice.revealed.length) {
        const owner = choice.controller
        const p = next.players[owner]
        const drawn = choice.revealed[deckIndex]
        // A re-offer (`held`) already pulled the window out of the deck; a first pass still has it
        // sitting on top. Reading that wrong either duplicates the window or deletes the cards under it.
        const rest = choice.held ? p.deck : p.deck.slice(choice.revealed.length)
        const others = choice.revealed.filter((_, i) => i !== deckIndex)
        const remaining = (choice.remaining ?? 1) - 1
        // Re-index the surviving eligible positions rather than looking card ids up: a deck holds
        // duplicates, so an id is not a position.
        const kept = choice.revealed.map((_, i) => i).filter(i => i !== deckIndex)
        const stillEligible = kept.flatMap((oldIdx, newIdx) => (choice.eligibleIndices.includes(oldIdx) ? [newIdx] : []))
        // "Search …, discard it, and for this phase you may play that card from your discard pile"
        // (Cobb Vanth, Aid from the Innocent): the find goes to the pile rather than the hand, and
        // the permission is left over it. Otherwise the find is drawn, as every other search does.
        const keep = (st: GameState, deck: string[], andThen: string[] = []): GameState => choice.discardIt
          ? discardTaken(updatePlayer(st, owner, { deck }), owner, 'deck', [drawn, ...andThen])
          : discardTaken(updatePlayer(st, owner, { hand: [...st.players[owner].hand, drawn], deck }), owner, 'deck', andThen)
        const grant = (st: GameState): GameState => choice.grantPlay
          ? addDiscardPlayGrant(st, { ...choice.grantPlay, player: owner, owner, cardId: drawn })
          : st

        if (remaining > 0 && stillEligible.length > 0) {
          // Grand Moff Tarkin's "up to 2": draw again from what is left of the same window, which
          // stays out of the deck until the player stops or runs out.
          next = grant(keep(next, rest))
          next = pushChoice(next, { ...choice, revealed: others, eligibleIndices: stillEligible, remaining, held: true })
          break
        }
        // I've Found Them discards what it did not draw; every other search bottoms it. Jendirian Valley
        // resources the card it found, exhausted (CR 1.7.7), rather than drawing it.
        if (choice.resourceIt) {
          next = afterResourcing(updatePlayer(next, owner, { resources: [...p.resources, { cardId: drawn, exhausted: true }], deck: [...rest, ...others] }), owner)
        } else if (choice.toTop) {
          next = updatePlayer(next, owner, { deck: [drawn, ...rest, ...others] })
        } else {
          next = choice.discardRest
            ? grant(keep(next, rest, others))
            : grant(keep(next, [...rest, ...others]))
        }
        if (choice.shuffle) {
          next = { ...updatePlayer(next, owner, { deck: seededShuffle(next.players[owner].deck, next.rngSeed) }), rngSeed: nextSeed(next.rngSeed) }
        }
        // Sense Through the Force: a correct guess at the drawn card's cost pays out.
        if (choice.guessedCost !== undefined && next.cards[drawn]?.cost === choice.guessedCost) {
          const targets = next.players[owner].units.filter(u => unitHasTrait(next, u, 'Force')).map(u => u.instanceId)
          if (targets.length > 0) {
            next = pushChoice(next, { kind: 'mayGiveTokens', id: `${choice.id}-sense`, controller: owner, token: TOKEN_ADVANTAGE, count: 3, targets })
          }
        }
        if (choice.then) next = runIfYouDo(next, choice.then)
      }
      break
    }
    case 'variableStrike': {
      // The Cyborg Mech: deal 5 to a damaged target, else 2 to an undamaged one.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        const found = findUnit(next, targetInstanceId)
        const amount = found && found.unit.damage > 0 ? choice.damagedAmount : choice.undamagedAmount
        next = dealDamageToUnit(next, targetInstanceId, amount)
        next = checkWin(next)
        if (next.winner !== null) return next
      }
      break
    }
    case 'healForAdvantage': {
      // Barriss Offee: heal min(maxHeal, damage) from the unit and give it that many Advantage tokens.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        const found = findUnit(next, targetInstanceId)
        const healed = found ? Math.min(choice.maxHeal, found.unit.damage) : 0
        if (healed > 0) {
          next = healUnit(next, targetInstanceId, healed)
          next = giveTokens(next, targetInstanceId, TOKEN_ADVANTAGE, healed, choice.controller)
        }
      }
      break
    }
    case 'mayDoubleTokens': {
      // Moff Jerjerrod: defeat him, then top the batch up by the same number again.
      next = defeatUnit(next, choice.unitId)
      for (let i = 0; i < choice.count; i++) next = createTokenUnit(next, choice.controller, choice.token)
      next = checkWin(next)
      if (next.winner !== null) return next
      break
    }
    case 'nameCard': {
      // Ryder Azadi: record the named card on this unit — the opponent can't play cards with
      // that name while it's in play (enforced in legalMoves). Naming is mandatory.
      if (cardName && choice.then) {
        next = runIfYouDo(next, choice.then, { nameChosen: cardName })
      } else if (cardName && choice.phaseBan) {
        next = { ...next, bannedNames: [...(next.bannedNames ?? []), cardName] }
      } else if (cardName) {
        next = updatePlayer(next, choice.controller, {
          units: next.players[choice.controller].units.map(u =>
            (u.instanceId === choice.unitId
              ? { ...u, namedCard: cardName, ...(choice.surcharge !== undefined && { namedCardSurcharge: choice.surcharge }) }
              : u)),
        })
      }
      break
    }
    case 'nameTrait': {
      // The First Legion: the named Trait comes off every card the losing player owns for the phase,
      // wherever it is. Naming is mandatory, so an answer with no name does nothing rather than
      // spending the ability on a no-op.
      if (traitName) next = removeTraitFromCards(next, choice.losesIt, traitName)
      break
    }
    case 'mayResourceTop':
      // Resupply Carrier / Cham Syndulla: the top card of the deck goes into play as a resource.
      next = resourceTopOfDeck(next, choice.controller)
      break
    case 'mayDefeatSelfSearch': {
      // Admiral Ackbar: defeat this unit, then search the top 10 for space units to play free.
      next = defeatUnit(next, choice.unitId)
      next = checkWin(next)
      if (next.winner !== null) return next
      next = startAckbarSearch(next, choice.controller, choice.id)
      break
    }
    case 'searchPlayFree': {
      // Admiral Ackbar: play the chosen revealed space unit for free (it may trigger its own
      // When Played — that sub-choice resolves first, then we re-offer the rest of the budget).
      if (deckIndex !== undefined && choice.eligibleIndices.includes(deckIndex)) {
        const owner = choice.controller
        const cardId = choice.revealed[deckIndex]
        const played = next.cards[cardId]
        const cost = played?.cost ?? 0
        // Kelleran Beq buys the unit at a discount instead of playing it free, so it is paid for here.
        let resourcesPaid = 0
        if (choice.costDelta !== undefined && played) {
          resourcesPaid = Math.max(0, effectiveCost(next, owner, played) + choice.costDelta)
          next = pay(next, owner, resourcesPaid)
        }
        const enteredId = `u${next.instanceCounter}`
        next = playUnitCard(next, owner, cardId, choice.entersReady === true, resourcesPaid)
        if (choice.thenDelay) next = addDelayedEffect(next, { ...choice.thenDelay, owner, unitId: enteredId })
        if (choice.thenDamage) next = dealDamageToUnit(next, enteredId, choice.thenDamage)
        next = checkWin(next)
        if (next.winner !== null) return next
        const revealed = choice.revealed.filter((_, i) => i !== deckIndex)
        const budget = choice.budget - cost
        const eligibleIndices = ackbarEligible(next, revealed, budget, choice.filter, choice.costDelta, owner)
        // Eye of Sion plays exactly one; Ackbar keeps offering until the budget runs out.
        const maxPlays = choice.maxPlays === undefined ? undefined : choice.maxPlays - 1
        if (!choice.playOne && budget > 0 && eligibleIndices.length > 0 && maxPlays !== 0) {
          next = pushChoice(next, { kind: 'searchPlayFree', id: choice.id, controller: owner, revealed, eligibleIndices, budget, filter: choice.filter, costDelta: choice.costDelta, ...(maxPlays !== undefined ? { maxPlays } : {}), ...(choice.thenDamage ? { thenDamage: choice.thenDamage } : {}) })
        } else {
          next = updatePlayer(next, owner, { deck: [...next.players[owner].deck, ...revealed] }) // bottom the leftovers
        }
      }
      break
    }
    case 'selectUniqueToDefeat': {
      // Unique rule: defeat the chosen duplicate upgrade. A third copy is raised again by
      // `uniqueChecks` as this step ends.
      const pick = choice.candidates[optionIndex ?? 0]
      if (pick) next = defeatUpgradeAt(next, pick.unitId, pick.upgradeIndex)
      break
    }
    case 'opponentGivesAdvantage':
      // Sabine front: the opponent gives `count` Advantage tokens to their chosen unit.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        next = giveTokens(next, targetInstanceId, TOKEN_ADVANTAGE, choice.count, choice.controller)
      }
      break
    case 'multiPick':
      // Repeatable board-target pick: apply the per-pick effect, then re-offer the remaining
      // eligible targets — Inspiring Veteran (up to N Advantage), Pre Vizsla (defeat within an HP budget).
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        if (choice.spec.mode === 'giveAdvantage' || choice.spec.mode === 'dealEach') {
          const targets = choice.targets.filter(id => id !== targetInstanceId)
          const remaining = choice.spec.remaining - 1
          if (choice.spec.mode === 'giveAdvantage') {
            next = giveToken(next, targetInstanceId, TOKEN_ADVANTAGE, choice.controller)
            // Spread the choice so it carries its `source` across the re-offer: it keeps the same
            // id, so the stamper reads it as pre-existing and will not re-attribute it (#374).
            if (remaining > 0 && targets.length > 0) next = pushChoice(next, { ...choice, targets, spec: { mode: 'giveAdvantage', remaining } })
          } else {
            const amount = choice.spec.amount
            next = dealDamageToUnit(next, targetInstanceId, amount)
            next = checkWin(next)
            if (next.winner !== null) return next
            if (remaining > 0 && targets.length > 0) next = pushChoice(next, { ...choice, targets, spec: { mode: 'dealEach', amount, remaining } })
            else next = multiPickAttack(next, choice)
          }
        } else if (choice.spec.mode === 'exhaust') {
          // Keep Them Talking: exhaust up to N of the eligible units.
          next = exhaustUnit(next, targetInstanceId)
          const targets = choice.targets.filter(id => id !== targetInstanceId)
          const remaining = choice.spec.remaining - 1
          if (remaining > 0 && targets.length > 0) next = pushChoice(next, { ...choice, targets, spec: { mode: 'exhaust', remaining } })
        } else if (choice.spec.mode === 'defeat') {
          // The Desolation of Hoth: defeat up to N, one pick at a time. Each is its own defeat, which
          // is right for a card that names them one after another rather than wiping a board.
          next = defeatUnit(next, targetInstanceId)
          next = checkWin(next)
          if (next.winner !== null) return next
          const targets = choice.targets.filter(id => id !== targetInstanceId)
          const remaining = choice.spec.remaining - 1
          if (remaining > 0 && targets.length > 0) next = pushChoice(next, { ...choice, targets, spec: { mode: 'defeat', remaining } })
        } else {
          const found = findUnit(next, targetInstanceId)
          const remHp = found ? Math.max(0, effectiveHp(next, found.unit) - found.unit.damage) : 0
          next = createTokenUnit(defeatUnit(next, targetInstanceId), choice.controller, choice.spec.token)
          next = checkWin(next)
          if (next.winner !== null) return next
          const budget = choice.spec.budget - remHp
          // Re-offer from the ORIGINAL candidate set (minus the one just defeated), filtered by the
          // remaining budget — so the tokens created this way don't become targets themselves.
          const targets = choice.targets.filter(id => {
            if (id === targetInstanceId) return false
            const u = findUnit(next, id)?.unit
            return u !== undefined && effectiveHp(next, u) - u.damage <= budget
          })
          if (budget > 0 && targets.length > 0) next = pushChoice(next, { ...choice, targets, spec: { mode: 'defeatForToken', budget, token: choice.spec.token } })
        }
      }
      break
    case 'selectUniqueUnitToDefeat': {
      // Unique rule for units: defeat the chosen duplicate, a unit picked off the board or a Pilot's
      // upgrade copy picked by index. A third copy is raised again by `uniqueChecks` as this step ends.
      const upgradePick = optionIndex === undefined ? undefined : choice.upgradeCandidates?.[optionIndex]
      if (upgradePick) {
        next = defeatUpgradeAt(next, upgradePick.unitId, upgradePick.upgradeIndex)
      } else if (targetInstanceId && choice.candidates.includes(targetInstanceId)) {
        next = defeatUnit(next, targetInstanceId)
        next = checkWin(next)
        if (next.winner !== null) return next
      }
      break
    }
    case 'selectUnitToDefeat':
      // Defeat the chosen unit; the card decided which ones were eligible.
      if (targetInstanceId) {
        const defeatedCardId = findUnit(next, targetInstanceId)?.unit.cardId
        next = defeatUnit(next, targetInstanceId)
        next = checkWin(next)
        if (next.winner !== null) return next
        // "If you do, resource the top card of your deck" (Long Live the Empire).
        if (choice.thenResource) next = resourceTopOfDeck(next, choice.controller)
        // "Then, you may play that unit from your discard pile for free" (One Must Destroy to Create,
        // Old Daka). The unit the defeat just put there, so the pile is searched for it by index.
        const replayIndex = defeatedCardId === undefined ? -1 : next.players[choice.controller].discard.lastIndexOf(defeatedCardId)
        if (choice.thenReplayFromDiscard && defeatedCardId !== undefined && replayIndex !== -1) {
          next = pushChoice(next, {
            kind: 'playCardFrom', id: `${choice.id}-replay`, controller: choice.controller, zone: 'discard',
            candidates: [{ index: replayIndex, cardId: defeatedCardId }], optional: true, free: true,
          })
        }
        // "If you do, ready a friendly unit with N or less power" (You Have Failed Me).
        const maxPower = choice.thenReadyFriendlyMaxPower
        if (maxPower !== undefined) {
          const targets = next.players[choice.controller].units.filter(u => effectivePower(next, u) <= maxPower).map(u => u.instanceId)
          if (targets.length > 0) next = pushChoice(next, { kind: 'selectUnitToReady', id: `${choice.id}-ready`, controller: choice.controller, targets })
        }
      }
      break
    case 'mayDeployLeader':
      // Grogu: deploy via the triggered epic action, not once-per-game, so it doesn't use up
      // the epic action (`epicUsed: false`), letting Grogu redeploy after being defeated + readying.
      next = deployLeader(next, false)
      break
    case 'playCardFrom': {
      // The general play out of a zone. An upgrade cannot be priced until its host is known, so it
      // goes on to the attach step; anything else is played here and then runs the card's tail.
      const pick = choice.candidates[optionIndex ?? 0]
      const card = pick ? next.cards[pick.cardId] : undefined
      if (pick && card) {
        if (choice.markUsed) next = markAbilityUsed(next, choice.controller, choice.markUsed.instanceId, choice.markUsed.key)
        if (choice.piloting || (card.type === 'upgrade' && !isFortify(card))) {
          const targets = validPlayTargets(next, choice.controller, choice.zone, pick.index, pick.cardId, choice, choice.targetUnits)
          if (targets.length > 0) {
            next = pushChoice(next, { kind: 'attachPlayedCard', id: `${choice.id}-attach`, controller: choice.controller, zone: choice.zone, index: pick.index, cardId: pick.cardId, targets, candidates: choice.candidates, targetUnits: choice.targetUnits, free: choice.free, costDelta: choice.costDelta, traitCostDelta: choice.traitCostDelta, waive: choice.waive, ...(choice.piloting ? { piloting: true } : {}), ...(choice.plot ? { plot: true } : {}), then: choice.then })
          }
        } else {
          next = playFromZone(next, choice.controller, choice.zone, pick, choice, undefined, choice.then)
          if (next.winner !== null) return next
          next = runPlayFromTail(next, choice, pick)
          if (next.winner !== null) return next
        }
      }
      break
    }
    case 'attachPlayedCard': {
      // Play the upgrade picked above onto the chosen unit, paying for it against that host.
      if (targetInstanceId && choice.targets.includes(targetInstanceId)) {
        next = playFromZone(next, choice.controller, choice.zone, { index: choice.index, cardId: choice.cardId }, choice, targetInstanceId, choice.then)
        if (next.winner !== null) return next
        next = runPlayFromTail(next, choice, { index: choice.index, cardId: choice.cardId })
        if (next.winner !== null) return next
      }
      break
    }
    case 'mayResourceFromHand':
      // "You may resource a card from your hand" (Osha): CR 1.7.7 places it facedown and exhausted,
      // which `addResourceFromHand` does.
      if (handIndex !== undefined && handIndex < next.players[choice.controller].hand.length) {
        next = afterResourcing(updatePlayer(next, choice.controller, addResourceFromHand(next.players[choice.controller], handIndex)), choice.controller)
      }
      break
    case 'playUnitFromHand': {
      // Play the chosen hand unit, paying its cost + costDelta, entering ready if the ability says so.
      const p = next.players[choice.controller]
      const cardId = handIndex !== undefined ? p.hand[handIndex] : undefined
      const card = cardId ? next.cards[cardId] : undefined
      if (handIndex !== undefined && card?.type === 'unit') {
        const cost = handUnitCost(next, choice.controller, card, choice.costDelta)
        next = updatePlayer(pay(next, choice.controller, cost), choice.controller, { hand: p.hand.filter((_, i) => i !== handIndex) })
        // `playUnitCard` names the new unit from the counter it is about to consume, so this is its id.
        const enteredId = `u${next.instanceCounter}`
        const fate: EntryFate | undefined = choice.thenDefeatIt ? { defeat: true } : choice.thenCaptureBy ? { capturedBy: choice.thenCaptureBy } : undefined
        next = playUnitCard(next, choice.controller, cardId!, choice.entersReady, cost, undefined, undefined, PLAYED_FROM_HAND, fate)
        // "Deal 4 damage to it" (Reckless Landing) — the unit just played, which can only be
        // addressed now that it is on the board.
        if (choice.thenDamageIt) next = dealDamageToUnit(next, enteredId, choice.thenDamageIt)
        if (choice.thenTokens) next = giveMixedTokens(next, enteredId, choice.thenTokens, choice.controller)
        if (choice.thenDamageOwnBase) next = dealDamageToBase(next, choice.controller, card.cost)
        if (choice.thenDelay) next = addDelayedEffect(next, { ...choice.thenDelay, owner: choice.controller, unitId: enteredId })
        if (choice.thenLasting) next = addLastingEffect(next, { ...choice.thenLasting, targetInstanceId: enteredId })
        if (choice.thenDefeat) next = defeatUnits(next, choice.thenDefeat)
        next = checkWin(next)
        if (next.winner !== null) return next
        // The card's own follow-up, read from the state the play left: Grievous's second play prices
        // its candidates against the resources the first one did not spend.
        if (choice.then) next = runIfYouDo(next, choice.then, { cardChosen: cardId })
      }
      break
    }
    case 'search':
      // Improvised Identity: discard the chosen revealed ground unit, then offer the
      // follow-up attack that grants its abilities.
      if (deckIndex !== undefined) {
        const owner = choice.controller
        const discarded = next.players[owner].deck[deckIndex]
        if (discarded !== undefined) {
          next = discardCards(next, owner, 'deck', [deckIndex])
          next = pushChoice(next, { kind: 'mayAttack', id: choice.unitId, controller: owner, unitId: choice.unitId, grantCardId: discarded })
        }
      }
      break
    default:
      throw new Error(`acceptChoice: ${choice.kind} is not acceptable`)
  }
  return resumeAfterChoice(next, choice)
}

/**
 * Play the revealed top-of-deck card for free (Camtono). Unit → enters play;
 * upgrade → attaches to `targetInstanceId`; event → a temporary rule discards it with
 * no effect (until events are built). A no-op if the top card moved.
 */
function playTopCardFree(state: GameState, owner: PlayerId, cardId: string, targetInstanceId?: string): GameState {
  if (state.players[owner].deck[0] !== cardId) return state // top card changed; abort safely
  const type = state.cards[cardId]?.type
  const next = updatePlayer(state, owner, { deck: state.players[owner].deck.slice(1) }) // remove from deck

  if (type === 'unit') {
    return playUnitCard(next, owner, cardId)
  }
  if (type === 'upgrade' && targetInstanceId) {
    if (!findUnit(next, targetInstanceId)) return next // target gone
    return playUpgradeCardOnto(next, owner, cardId, targetInstanceId)
  }
  // Event (or an upgrade with no target): temporary stub — discard with no effect.
  note(next, { kind: 'discard', owner, cardIds: [cardId] })
  return updatePlayer(next, owner, { discard: [...next.players[owner].discard, cardId] })
}

/**
 * Unique rule (CR): a player can't control two units, or two upgrades, that share a unique title.
 * Checked as every step ends (each action, and each answer to a choice), for both players, whatever
 * put the second copy there: playing it, a rescue or a guardian leaving play, a change of control or
 * its end, an upgrade becoming a unit, taking control of an upgrade.
 *
 * Every duplicated title raises its own choice, and the unique choices go to the **front** of the
 * queue, the active player's first: the defeat is the next thing anyone answers, ahead of choices
 * already waiting or raised in the same step. They are rebuilt from the board each step, so a copy
 * that left play some other way drops out, and 3+ copies resolve down to one, one answer at a time.
 */
function uniqueChecks(state: GameState): GameState {
  const rest = (state.pendingChoices ?? []).filter(c => !isUniqueDefeat(c))
  let next: GameState = { ...state, pendingChoices: [] }
  const first = state.activePlayer
  for (const owner of [first, opponentOf(first)]) next = uniqueCheck(next, owner)
  const raised = next.pendingChoices ?? []
  if (raised.length === 0 && rest.length === (state.pendingChoices ?? []).length) return state
  const queue = [...raised, ...rest]
  return { ...next, pendingChoices: queue.length ? queue : undefined }
}

/** Each id that appears more than once in `ids`, once, in order of first appearance. */
const repeated = (ids: string[]): string[] => ids.filter((id, i) => ids.indexOf(id) === i && ids.lastIndexOf(id) !== i)

/**
 * Raise a choice for every unique title `owner` controls twice or more, counting the units and the
 * upgrades together: a Pilot is one title whether it is a unit or attached with Piloting.
 *
 * A title with a unit among its copies is picked off the board (`selectUniqueUnitToDefeat`), its
 * upgrade copies offered alongside by index; one held only as upgrades keeps the upgrade picker
 * (`selectUniqueToDefeat`). An upgrade's controller is its owner (token upgrades aside, and those are
 * never unique), wherever it is attached. A unit that entered play as a copy (Clone) is not unique.
 */
function uniqueCheck(state: GameState, owner: PlayerId): GameState {
  const units = state.players[owner].units.filter(u => state.cards[u.cardId]?.unique && u.physicalCardId === undefined)
  const upgrades: UpgradeRef[] = []
  for (const pid of ['player', 'opponent'] as PlayerId[]) {
    for (const u of state.players[pid].units) {
      u.upgrades.forEach((up, i) => {
        if (up.owner === owner && state.cards[up.cardId]?.unique) upgrades.push({ unitId: u.instanceId, upgradeIndex: i, cardId: up.cardId })
      })
    }
  }
  return repeated([...units.map(u => u.cardId), ...upgrades.map(r => r.cardId)]).reduce((s, cardId) => {
    const asUnits = units.filter(u => u.cardId === cardId).map(u => u.instanceId)
    const asUpgrades = upgrades.filter(r => r.cardId === cardId)
    return pushChoice(s, asUnits.length === 0
      ? { kind: 'selectUniqueToDefeat', id: `unique-${cardId}`, controller: owner, cardId, candidates: asUpgrades }
      : { kind: 'selectUniqueUnitToDefeat', id: `unique-unit-${cardId}`, controller: owner, cardId, candidates: asUnits, ...(asUpgrades.length ? { upgradeCandidates: asUpgrades } : {}) })
  }, state)
}

/**
 * Play an upgrade from hand and attach it to a unit. Any unit in play is a
 * valid target by default; a card narrows that with its `attachRestriction`. Cost + aspect penalty
 * apply as for units; the upgrade's power/HP and keywords then modify the unit
 * (via the stats/keyword helpers).
 *
 * With `piloting` the card is a Pilot unit played as an upgrade (CR Piloting): its bracket's cost and
 * aspects price it, and it goes only on a friendly Vehicle with room for a Pilot.
 */
function playUpgrade(state: GameState, handIndex: number, targetInstanceId: string, piloting = false): GameState {
  const playerId = state.activePlayer
  const p = state.players[playerId]
  const cardId = p.hand[handIndex]
  const card = cardId ? state.cards[cardId] : undefined
  if (!card || (piloting ? !card.piloting : card.type !== 'upgrade')) {
    throw new Error(`playUpgrade: hand index ${handIndex} is not a playable upgrade`)
  }
  if (piloting) {
    const host = p.units.find(u => u.instanceId === targetInstanceId)
    if (!host || !canTakePilot(state, host, card.id)) throw new Error(`playUpgrade: ${targetInstanceId} cannot take ${card.id} as a Pilot`)
    const pilotCost = effectiveCost(state, playerId, card, host, undefined, card.piloting)
    return playUpgradeOnto(pay(state, playerId, pilotCost), playerId, handIndex, targetInstanceId, true, pilotCost)
  }

  const targetOwner = (['player', 'opponent'] as PlayerId[]).find(id =>
    state.players[id].units.some(u => u.instanceId === targetInstanceId),
  )
  if (!targetOwner) {
    throw new Error(`playUpgrade: no unit ${targetInstanceId} to attach to`)
  }
  const targetUnit = state.players[targetOwner].units.find(u => u.instanceId === targetInstanceId)
  const cost = effectiveCost(state, playerId, card, targetUnit)
  return playUpgradeOnto(pay(state, playerId, cost), playerId, handIndex, targetInstanceId, false, cost)
}

/**
 * Play the upgrade at `handIndex` of `playerId`'s hand onto `targetInstanceId`, its cost already dealt
 * with, `paid` resources having been exhausted for it. The ordinary play pays first; an ability that
 * plays one for free (Cin Drallig) calls this directly.
 */
export function playUpgradeOnto(state: GameState, playerId: PlayerId, handIndex: number, targetInstanceId: string, unitCard = false, paid = 0): GameState {
  const cardId = state.players[playerId].hand[handIndex]
  if ((unitCard ? !state.cards[cardId]?.piloting : state.cards[cardId]?.type !== 'upgrade') || !findUnit(state, targetInstanceId)) return state
  const next = updatePlayer(state, playerId, { hand: state.players[playerId].hand.filter((_, i) => i !== handIndex) })
  return playUpgradeCardOnto(next, playerId, cardId, targetInstanceId, undefined, { ...PLAYED_FROM_HAND, paid }, unitCard)
}

/**
 * The one door for playing an upgrade: attach `cardId`, already taken out of whichever zone it was
 * played from and its cost dealt with, to `targetInstanceId`, record it as played, and fire what it
 * arriving sets off. `playUpgradeOnto` feeds it from hand; Reforge feeds it from a deck search, The Armorer
 * from the resource zone and Camtono from the top of the deck. `upgradeAttachSites.test.ts` fails on a new
 * hand-built attach, so a further zone comes through here too.
 */
function playUpgradeCardOnto(state: GameState, playerId: PlayerId, cardId: string, targetInstanceId?: string, cardOwner?: PlayerId, how: HowPlayed = PLAYED_ELSEWHERE, unitCard = false): GameState {
  const card = state.cards[cardId]
  if (!card || (card.type !== 'upgrade' && !unitCard)) return state
  // Fortify: "Attach this to your base, not a unit", whatever unit the play named.
  const onBase = isFortify(card)
  if (!onBase && (targetInstanceId === undefined || !findUnit(state, targetInstanceId))) return state
  // An upgrade played out of another player's discard pile stays theirs (CR 1.5.2), so the
  // attachment records them and the card goes back to their pile when it is defeated.
  const owner = cardOwner ?? playerId
  let next = onBase ? attachToBase(state, playerId, card.id) : attachUpgrades(state, targetInstanceId!, [{ cardId: card.id, owner, ...(how.smuggle ? { usingSmuggle: true } : {}), ...(unitCard ? { unitCard: true } : {}) }], true)
  next = recordCardPlayed(next, playerId, card.id) // after the cost ("the first upgrade you play each phase")
  // "The next <kind of> card you play" (Bendu, Tranquility): priced into the cost already paid, so spent now.
  const cardGrants = (next.players[playerId].nextUnitGrants ?? []).filter(g => g.anyCard && grantMatches(card, g, next, playerId))
  if (cardGrants.length > 0) next = updatePlayer(next, playerId, { nextUnitGrants: spendNextUnitGrants(next.players[playerId].nextUnitGrants, cardGrants) })

  // One upgrade arriving is one event: the host reacting to it attaching (Sabine Wren, and since this
  // is a play from whatever zone, "when you PLAY an upgrade on this unit" too, Gar Saxon) and the
  // upgrade's own "When Played" (CR 6.2.0f) are simultaneous, so they are one batch. A base upgrade's
  // source is `<cardId>-base`, so a choice its When Played raises has a stable id.
  next = fireBatch(next, [
    ...(onBase ? [] : collectUpgradeAttached(next, targetInstanceId!, true, playerId, card.id)),
    // A Pilot's "When played as an upgrade" is its upgrade side's When Played.
    ...(cardAbilitiesBlanked(next, card.id, owner) ? [] : collectCardTriggers('whenPlayed', unitCard ? upgradeSideId(card.id) : card.id, playerId, onBase ? baseSourceId(card.id) : targetInstanceId)),
    ...collectPlayUpgrade(next, playerId, card.id, onBase ? undefined : targetInstanceId),
    ...collectPlayCard(next, playerId, card.id, how),
  ])
  // Two upgrades with the same unique title on a base: the first is defeated. On a unit the player
  // chooses, which `uniqueChecks` raises as the step ends.
  if (onBase) next = baseUniqueCheck(next, playerId, card.id)
  return checkWin(next)
}

/** Attach an upgrade card `playerId` owns to their own base. */
function attachToBase(state: GameState, playerId: PlayerId, cardId: string): GameState {
  const base = state.players[playerId].base
  note(state, { kind: 'gain', on: playerId, cardIds: [cardId] })
  return updatePlayer(state, playerId, { base: { ...base, upgrades: [...(base.upgrades ?? []), { cardId, owner: playerId }] } })
}

/**
 * The unique rule on a base: a second copy of a unique upgrade there defeats the first. Vice Admiral
 * Rampart is not offered: the rule would find the two copies again at once, so standing in would only
 * lose him as well.
 */
function baseUniqueCheck(state: GameState, playerId: PlayerId, cardId: string): GameState {
  const copies = (state.players[playerId].base.upgrades ?? []).filter(u => u.cardId === cardId).length
  return state.cards[cardId]?.unique && copies > 1 ? defeatBaseUpgrade(state, playerId, cardId, false) : state
}

/**
 * "When you play an upgrade": the player's leader, base and units, told which card it was and, unless
 * it went on a base, which unit it went on ("on a unit: deal 1 damage to that unit", Dengar).
 */
function collectPlayUpgrade(state: GameState, playerId: PlayerId, cardId: string, hostId?: string): PendingTrigger[] {
  const ctx = { playedCardId: cardId, ...(hostId ? { targetInstanceId: hostId } : {}) }
  return [...collectPlayerTriggers(state, 'whenPlayUpgrade', playerId, ctx), ...collectUnitsTrigger(state, 'whenPlayUpgrade', playerId, ctx)]
}

/** Play the Fortify upgrade at `handIndex` of the active player's hand: pay for it, then attach it to their base. */
function playBaseUpgrade(state: GameState, handIndex: number): GameState {
  const playerId = state.activePlayer
  const p = state.players[playerId]
  const cardId = p.hand[handIndex]
  const card = cardId ? state.cards[cardId] : undefined
  if (!isFortify(card)) throw new Error(`playBaseUpgrade: hand index ${handIndex} is not a Fortify upgrade`)
  const cost = effectiveCost(state, playerId, card!)
  const paid = updatePlayer(pay(state, playerId, cost), playerId, { hand: p.hand.filter((_, i) => i !== handIndex) })
  return playUpgradeCardOnto(paid, playerId, cardId, undefined, undefined, { ...PLAYED_FROM_HAND, paid: cost })
}

/**
 * Use an "Action:" the active player's base has from an upgrade (Heavy Ion Cannon, Bacta Tank). A
 * "[defeat this upgrade]" cost is paid first, and a once-each-phase use is recorded; then the effect
 * runs, with the upgrade as its card, and the turn passes unless it raised a choice.
 */
function useBaseUpgradeAction(state: GameState, cardId: string, index: number): GameState {
  const owner = state.activePlayer
  const offered = usableBaseActions(state, owner).find(a => a.cardId === cardId && a.index === index)
  if (!offered) throw new Error(`useBaseAbility: ${cardId}#${index} is not usable`)
  let next = state
  if (offered.ability.defeatsSelf) next = defeatBaseUpgrade(next, owner, cardId)
  if (offered.ability.oncePerPhase) next = recordBaseActionUsed(next, owner, baseActionKey(cardId, index))
  if (offered.ability.usesEachGame !== undefined) {
    const b = next.players[owner].base
    next = updatePlayer(next, owner, { base: { ...b, actionsUsed: [...(b.actionsUsed ?? []), baseActionKey(cardId, index)] } })
  }
  const ctx = { owner, cardId, sourceInstanceId: baseSourceId(cardId) }
  next = runAttributed(next, { cardId, controller: owner }, s => offered.ability.effect(s, ctx))
  next = checkWin(next)
  if (next.winner !== null) return next
  next = handOffOpponentChoice(next, owner)
  return hasPendingChoices(next) ? next : advanceTurn(resetPasses(next))
}

/**
 * Use a unit's activated "Action:" ability. A once-per-round ability is marked
 * spent before its effect runs (so effects that raise a choice carry the mark), its
 * `cost` (C=N) is paid, then the turn passes — unless the ability raised a pending choice
 * (e.g. a search), which keeps the turn with the active player to resolve it.
 */
function useAbility(state: GameState, instanceId: string, cardId: string, index: number): GameState {
  const found = findUnit(state, instanceId)
  if (!found) throw new Error(`useAbility: no unit ${instanceId}`)
  const ability = getCardDefinition(cardId)?.actionAbilities?.[index]
  if (!ability) throw new Error(`useAbility: no ability ${cardId}#${index}`)
  // The player using it, who pays and owns the effect: the unit's controller, unless any player may
  // use the ability, when it is whoever is acting.
  const owner = ability.anyPlayer ? state.activePlayer : found.owner

  let next = state
  if (ability.cost) next = pay(next, owner, ability.cost)
  if (ability.exhaustCost) next = exhaustUnit(next, instanceId) // pay the "[Exhaust]" cost
  if (ability.oncePerRound) {
    const key = actionAbilityKey(cardId, index)
    next = updatePlayer(next, found.owner, {
      units: next.players[found.owner].units.map(u =>
        u.instanceId === instanceId ? { ...u, usedAbilities: [...(u.usedAbilities ?? []), key] } : u,
      ),
    })
  }
  const run = (s: GameState) => runAttributed(s, { cardId, controller: owner, instanceId }, s2 => ability.effect(s2, { owner, cardId, sourceInstanceId: instanceId }))
  // A "[use the Force]" cost is paid by using the Force, which "When you use the Force" hears once the ability has resolved.
  next = ability.useForceCost ? forceUse(next, owner, run) : run(next)
  next = checkWin(next)
  if (next.winner !== null) return next
  return hasPendingChoices(next) ? next : advanceTurn(resetPasses(next))
}

/**
 * Use an undeployed leader's activated "Action:" ability: pay its cost, exhaust
 * the leader (so it's once per round until it readies at regroup), run the effect with
 * the chosen target, then pass the turn — unless the effect raised a pending choice.
 */
function useLeaderAbility(state: GameState, index: number, targetInstanceId?: string): GameState {
  const owner = state.activePlayer
  const p = state.players[owner]
  if (p.leader.deployed || p.leader.exhausted || leaderAbilitiesBlanked(state, owner)) throw new Error('useLeaderAbility: leader unavailable')
  const ability = leaderActions(p.leader.cardId)[index]
  if (!ability) throw new Error(`useLeaderAbility: no leader action ${index}`)

  let next = updatePlayer(pay(state, owner, ability.cost ?? 0), owner, { leader: { ...p.leader, exhausted: true } })
  const run = (s: GameState) => runAttributed(s, { cardId: p.leader.cardId, controller: owner }, s2 => ability.effect(s2, { owner, cardId: p.leader.cardId, targetInstanceId }))
  next = ability.useForceCost ? forceUse(next, owner, run) : run(next) // the "[use the Force]" cost, as above
  next = checkWin(next)
  if (next.winner !== null) return next
  next = handOffOpponentChoice(next, owner)
  return hasPendingChoices(next) ? next : advanceTurn(resetPasses(next))
}

/**
 * Use the active player's base "Epic Action": mark it used (once each game, CR 2.5), run the
 * effect, then pass the turn unless it raised a pending choice. The base is not a unit, so the
 * ability's source is the base side of its card, the way an undeployed leader's action is.
 */
function useBaseAbility(state: GameState): GameState {
  const owner = state.activePlayer
  const p = state.players[owner]
  const ability = baseEpicAction(p.base.cardId)
  if (!ability) throw new Error(`useBaseAbility: ${p.base.cardId} has no Epic Action`)
  if (p.base.epicActionUsed) throw new Error('useBaseAbility: already used this game')

  let next = updatePlayer(state, owner, { base: { ...p.base, epicActionUsed: true } })
  next = runAttributed(next, { cardId: p.base.cardId, controller: owner }, s => ability.effect(s, { owner, cardId: p.base.cardId }))
  next = checkWin(next)
  if (next.winner !== null) return next
  next = handOffOpponentChoice(next, owner)
  return hasPendingChoices(next) ? next : advanceTurn(resetPasses(next))
}

/**
 * If an ability raised a choice controlled by the OTHER player (Sabine → "an opponent gives …")
 * and the actor has none of their own left to resolve, hand control to that opponent and
 * remember the actor so `resumeAfterChoice` restores them and advances the turn once it drains.
 * Generic; a no-op when the actor has their own choice to resolve first, or none was raised.
 */
/**
 * Follow-up once a `distributeTokens` pool is spent or stopped (Elzar Mann): the opponent
 * searches twice the number distributed for an event and draws it. Nothing distributed → no search.
 * The opponent makes the choice, so control hands over and returns via `pendingResumeActive`.
 */
function finishDistribution(state: GameState, choice: PendingChoice & { kind: 'distributeTokens' }, distributed: number): GameState {
  if (choice.then !== 'opponentSearchEvent' || distributed <= 0) return state
  const opponent = opponentOf(choice.controller)
  const revealed = state.players[opponent].deck.slice(0, distributed * 2)
  const eligibleIndices = revealed.flatMap((cardId, i) => (state.cards[cardId]?.type === 'event' ? [i] : []))
  // Raised even with no event among them (#413). This search belongs to the OPPONENT, so it is
  // their own deck they see: the overlays are gated on the choice's controller, so nothing of
  // theirs is shown to the player who triggered it.
  if (revealed.length === 0) return state
  const pushed = pushChoice(state, { kind: 'searchDraw', id: `${choice.id}-oppsearch`, controller: opponent, revealed, eligibleIndices })
  return handOffOpponentChoice(pushed, choice.controller)
}

function handOffOpponentChoice(state: GameState, actor: PlayerId): GameState {
  if (!hasPendingChoices(state)) return state
  const queue = state.pendingChoices!
  // Ordering is NOT decided here. It belongs to the trigger queue, which holds abilities rather than
  // the choices some of them happen to raise, and this function only ever sees the latter.
  if (queue.some(c => c.controller === actor)) return state
  const other = queue[0].controller
  return other === actor ? state : { ...state, activePlayer: other, pendingResumeActive: actor }
}

/** The step a deploy's "discard a card from your hand" cost resumes at, followed by how many are left. */
const DEPLOY_DISCARD = 'deployDiscard:'

/**
 * The deploy the leader menu offers. By default the Epic Action, which spends no resources (CR 2.6.1).
 * A leader that prints its own deploy (`CardDefinition.deploy`) pays it first: the cost (Credit tokens
 * may pay), exhausting the leader, then each discard, picked one at a time. One that is an ordinary
 * Action does not spend the epic action.
 */
function deployByAction(state: GameState): GameState {
  const playerId = state.activePlayer
  const spec = getCardDefinition(state.players[playerId].leader.cardId)?.deploy
  if (!spec) return deployLeader(state)
  const paid = pay(state, playerId, spec.cost ?? 0)
  return deployAfterDiscards(spec.exhaust ? exhaustLeader(paid, playerId) : paid, playerId, spec.discard ?? 0)
}

/** Ask for the next of `left` discards a deploy costs, or deploy once none are left. */
function deployAfterDiscards(state: GameState, playerId: PlayerId, left: number): GameState {
  const { leader, hand } = state.players[playerId]
  if (left <= 0 || hand.length === 0) return deployLeader(state, !getCardDefinition(leader.cardId)?.deploy?.action)
  return pushChoice(state, {
    kind: 'selectHandCardThen', id: `${leader.cardId}-deploy-discard-${left}`, controller: playerId,
    handIndices: hand.map((_, i) => i), text: `discard a card from your hand to deploy (${left} to discard)`,
    then: { cardId: leader.cardId, owner: playerId, step: `${DEPLOY_DISCARD}${left}` },
  })
}

/**
 * Deploy the active player's leader. The epic action sets `epicActionUsed` so it can't be used again
 * (and a defeated leader can't redeploy, CR 3.4.5). A deploy that is not the epic action passes
 * `epicUsed: false`, so the leader can redeploy after being defeated: Grogu's triggered one ("if this
 * leader is ready") and an ordinary Action deploy (Admiral Trench, Bail Organa).
 */
function deployLeader(state: GameState, epicUsed = true): GameState {
  const playerId = state.activePlayer
  const p = state.players[playerId]
  if (p.leader.deployed || (epicUsed && p.leader.epicActionUsed)) {
    throw new Error('deployLeader: leader cannot deploy')
  }

  // The leader arrives in the ground arena, ready (CR 3.4.4).
  const leaderUnit: UnitState = {
    instanceId: `u${state.instanceCounter}`,
    cardId: p.leader.cardId,
    arena: 'ground',
    damage: 0,
    exhausted: false,
    isLeader: true,
    upgrades: [],
  }

  note(state, { kind: 'enter', unit: unitRef(leaderUnit, playerId) })
  let next = updatePlayer(state, playerId, {
    leader: { ...p.leader, deployed: true, epicActionUsed: epicUsed ? true : p.leader.epicActionUsed },
    units: [...p.units, leaderUnit],
  })
  next = recordUnitEntered({ ...next, instanceCounter: state.instanceCounter + 1 }, playerId, leaderUnit.instanceId)
  // A deployed leader enters ready (CR 3.4.4) and brings its on-enter keywords, including any GRANTED
  // at deploy (Moff Gideon gains keywords from an Imperial in your discard): Hidden as it arrives, and
  // Shielded and an Ambush or Support attack as abilities.
  next = applyHidden(next, playerId, leaderUnit.instanceId)
  // Those, its own "When Deployed" and everything reacting to a unit entering play are ONE batch: one
  // leader arriving is one event, and its controller orders it (the keywords resolve like "When
  // Deployed" abilities, CR 7.5.5a and 7.5.12a). No route point is passed, so nothing reading "when
  // you play a unit" fires: a deployed leader is considered deployed, not played (CR 3).
  const inPlay = next.players[playerId].units.find(u => u.instanceId === leaderUnit.instanceId)
  next = inPlay
    ? fireBatch(next, [
      ...collectDeployKeywords(next, playerId, inPlay),
      ...collectUnitTriggers(next, 'whenDeployed', inPlay, playerId),
      ...collectArrivalTriggers(next, undefined, playerId, leaderUnit.instanceId),
    ])
    : next
  return offerPlotPlays(next, playerId, leaderUnit.instanceId)
}

/**
 * Deploy `playerId`'s leader as a Pilot upgrade on the friendly Vehicle `hostId` (CR Piloting): the
 * leader card attaches as a unit-card attachment, so the host gets its printed upgrade +X/+Y and its
 * upgrade side's abilities (`upgradeSideId`, which makes the host a leader unit). It is the epic action
 * unless `epicUsed` is false, which is how Poe Dameron's front ("Flip this leader and attach him")
 * arrives. What reacts is the host's attach reactions together with the upgrade side's own "When
 * deployed as an upgrade" (its `whenDeployed`), and the Plot plays a deploy offers. Leaving play is
 * `sendAttachmentFromPlay`.
 */
export function deployLeaderAsPilot(state: GameState, playerId: PlayerId, hostId: string, epicUsed = true): GameState {
  const p = state.players[playerId]
  const host = p.units.find(u => u.instanceId === hostId)
  if (p.leader.deployed || (epicUsed && p.leader.epicActionUsed) || !host || !canTakePilot(state, host, p.leader.cardId)) {
    throw new Error(`deployLeaderAsPilot: ${p.leader.cardId} cannot deploy onto ${hostId}`)
  }
  let next = updatePlayer(state, playerId, { leader: { ...p.leader, deployed: true, epicActionUsed: epicUsed ? true : p.leader.epicActionUsed } })
  next = attachUpgrades(next, hostId, [{ cardId: p.leader.cardId, owner: playerId, unitCard: true }])
  const side = upgradeSideId(p.leader.cardId)
  const onHost = findUnit(next, hostId)!.unit
  next = fireBatch(next, [
    ...collectUpgradeAttached(next, hostId, false, playerId, p.leader.cardId),
    ...collectUnitTriggers(next, 'whenDeployed', onHost, playerId).filter(t => t.cardId === side),
  ])
  return offerPlotPlays(next, playerId, hostId)
}

/**
 * Plot (CR 14): "When you deploy a leader, you may play this card from your resources, paying its
 * cost. Replace it with the top card of your deck." Not a per-card ability (the card sits inert in
 * the resource zone, so it has no registered `whenDeployed`): every Plot card in the deploying
 * player's own resources reacts to the same deploy event, so this raises one `playCardFrom` choice
 * over all of them and re-offers it (`then.again`) until the player declines or none are left, the
 * same "one at a time" shape Endless Legions already uses for its own repeated plays. The cost is
 * the card's own printed cost: no `altCost`, unlike Smuggle.
 */
function offerPlotPlays(state: GameState, playerId: PlayerId, sourceId: string): GameState {
  // Plot is a keyword ability, gone from a card that has lost its abilities (Galen Erso).
  const candidates = playFromCandidates(state, playerId, 'resources', { plot: true }, card => isPlot(card) && !(card && cardAbilitiesBlanked(state, card.id, playerId)))
  if (candidates.length === 0) return state
  return pushChoice(state, {
    kind: 'playCardFrom', id: `${sourceId}-plot`, controller: playerId, zone: 'resources', candidates,
    optional: true, plot: true, then: { resourceTop: playerId, again: true },
  })
}

/**
 * Hidden → unattackable until the next phase, read from the unit's LIVE keywords now that it is in
 * play.
 *
 * Live rather than printed, because a unit can gain it only once it is on the board: every friendly
 * Inquisitor gains Hidden from the Grand Inquisitor. Read from the card alone it is silently dropped,
 * since the condition needs a unit to look at. `shieldedOnEntry` reads Shielded the same way.
 *
 * Shared by a unit played from hand and a leader deploying.
 */
function applyHidden(state: GameState, owner: PlayerId, instanceId: string): GameState {
  const hideable = state.players[owner].units.find(u => u.instanceId === instanceId)
  if (!hideable || hideable.hidden || !unitHasKeyword(state, hideable, 'Hidden')) return state
  return updatePlayer(state, owner, {
    units: state.players[owner].units.map(u => (u.instanceId === instanceId ? { ...u, hidden: true } : u)),
  })
}

/**
 * The Shielded ability a unit entering play brings to its arrival batch, read from its LIVE keywords
 * (Privateer Scyk has Shielded while you control another Cunning unit, which only a unit on the
 * board can be asked). Whether it triggers is settled here, as the unit arrives; when it resolves is
 * its controller's call. Shared by a unit played and a leader deploying.
 */
function shieldedOnEntry(state: GameState, entered: UnitState): string[] {
  return unitHasKeyword(state, entered, 'Shielded') ? [KEYWORD_SHIELDED] : []
}

/**
 * The keyword abilities a just-DEPLOYED leader unit brings to its arrival batch: Shielded, then
 * Ambush (this unit may attack now) or Support (another ready unit may attack). Read from the unit's
 * LIVE keywords, so keywords granted at deploy count (Moff Gideon from a discard Imperial). A leader
 * always enters ready, so its Ambush leaves it ready whether or not the attack is taken. (Units
 * played from hand settle the equivalent inline in `playUnitCard`.)
 */
function collectDeployKeywords(state: GameState, owner: PlayerId, leaderUnit: UnitState): PendingTrigger[] {
  const keywords = shieldedOnEntry(state, leaderUnit)
  // Ambush is queued with or without a target: the ability asks again as it resolves.
  if (unitHasKeyword(state, leaderUnit, 'Ambush')) {
    keywords.push(KEYWORD_AMBUSH)
  } else if (unitHasKeyword(state, leaderUnit, 'Support')) {
    keywords.push(KEYWORD_SUPPORT)
  }
  return keywords.flatMap(kw => collectCardTriggers('whenPlayed', kw, owner, leaderUnit.instanceId, { ambushStaysReady: true }))
}

function takeInitiative(state: GameState): GameState {
  const playerId = state.activePlayer
  // Taking the initiative immediately after an opponent's pass ends the action phase (CR 1.15.5c).
  const endsPhase = state.consecutivePasses >= 1
  let taken: GameState = { ...state, initiative: playerId, initiativeTakenBy: playerId }
  // "The next time you take the initiative this phase" (Premonition of Doom).
  taken = runDelayed(taken, 'takeInitiative', playerId)
  // "When you take the initiative" (Mandalorian): fire before the turn transition. If the batch stops
  // to ask something, hold with the taker and finish the transition once it drains (resumeAfterChoice).
  // The taker's units carry the trigger as well as their leader (Grogu the unit).
  const before = taken
  taken = fireBatch(taken, [
    ...collectPlayerTriggers(taken, 'whenTakeInitiative', playerId),
    ...collectUnitsTrigger(taken, 'whenTakeInitiative', playerId),
  ])
  if (batchOutstanding(before, taken)) {
    return { ...taken, pendingInitiativeEndsPhase: endsPhase }
  }
  return endsPhase ? enterRegroup(taken) : { ...taken, activePlayer: opponentOf(playerId) }
}

function pass(state: GameState): GameState {
  const passes = state.consecutivePasses + 1
  if (passes >= 2) return enterRegroup(state)
  return advanceTurn({ ...state, consecutivePasses: passes })
}

// ---------------------------------------------------------------------------
// Combat resolution
// ---------------------------------------------------------------------------

/**
 * Advantage gives +1/0 until the unit next completes an attack or defence, then
 * the token is removed. Called for the attacker and defender after
 * combat; a no-op if the unit has no Advantage token (or was defeated).
 */
function consumeAdvantage(state: GameState, owner: PlayerId, instanceId: string): GameState {
  const unit = state.players[owner].units.find(u => u.instanceId === instanceId)
  if (!unit || !hasToken(unit.upgrades, TOKEN_ADVANTAGE)) return state
  // "They aren't defeated after combat" (Eviscerator): inert tokens stay put, and nothing is
  // defeated, so no reaction fires either.
  if (friendlyAdvantageInert(state, owner)) return state
  // A unit's next attack/defence removes ALL its Advantage tokens (each gave +1/0), unless
  // another ability says otherwise. Spending one DEFEATS it (#419), so this goes through the
  // shared defeat path rather than filtering the array: Baylan Skoll and Zeb Orrelios both watch.
  return defeatTokensOn(state, owner, instanceId, TOKEN_ADVANTAGE)
}

/** Fire "When Attack Ends" abilities on the attacker (card + upgrades), if it
 *  survived the combat. `ctx` carries what the attack did (target, whether
 *  it damaged the base) for abilities like Whistling Birds. */
function fireAttackEnd(state: GameState, owner: PlayerId, attackerId: string, ctx: TriggerContext, captured?: UnitState): GameState {
  // "When THIS unit's attack ends" — the attacker only (Camtono, Whistling Birds). Still
  // triggers if the attacker was defeated by combat damage (CR 7.6 / 1258) — fall back to
  // its last-known state (with its upgrades).
  const attacker = state.players[owner].units.find(u => u.instanceId === attackerId) ?? captured
  const fullCtx = { ...ctx, attackerInstanceId: attackerId, ...(attacker ? { attackerCardId: attacker.cardId } : {}) }
  const owed = attacker ? collectUnitTriggers(state, 'onAttackEnd', attacker, owner, fullCtx) : []
  // "When a friendly unit's attack ends": every unit the attacker's controller has, plus their
  // undeployed leader. One event, so all of it is one batch.
  owed.push(...collectUnitsTrigger(state, 'whenFriendlyAttackEnds', owner, fullCtx))
  owed.push(...collectPlayerTriggers(state, 'whenFriendlyAttackEnds', owner, fullCtx))
  return fireBatch(state, owed)
}

/**
 * Whether an event's batch is still going: it stopped to ask something, or it has abilities left to
 * resolve. Either way the caller must suspend and let `resumeAfterChoice` pick the batch back up,
 * rather than carrying on as though the event had finished.
 *
 * Counting only the choices raised (as this did before the batch existed) is not enough: an ability
 * waiting its turn in the queue has raised nothing yet and is just as unfinished.
 */
function batchOutstanding(before: GameState, after: GameState): boolean {
  return (after.pendingChoices?.length ?? 0) > (before.pendingChoices?.length ?? 0)
    || (after.pendingTriggers ?? []).length > 0
}

/** Fire a trigger for every unit in play, both sides, as one batch. Board-wide events like regroup start. */
/** `point` on every unit in play and each undeployed leader (Doctor Aphra's "when the regroup phase starts"), as one batch. */
function fireForAllUnits(state: GameState, point: TriggerPoint): GameState {
  return fireBatch(state, (['player', 'opponent'] as PlayerId[]).flatMap(owner => [
    ...collectPlayerTriggers(state, point, owner),
    ...collectUnitsTrigger(state, point, owner),
  ]))
}

/**
 * Begin an attack: exhaust the attacker and fire its On Attack batch (Restore included), then either finish
 * inline or — if the defender has an "On Defense" ability that raises a choice —
 * suspend the combat before damage and hand control to the defender. Combat damage
 * itself is dealt by `completeAttack` (immediately, or on resume after the choice).
 */
function attack(state: GameState, attackerId: string, target: AttackTarget, viaAmbush = false, mayBeExhausted = false): GameState {
  const playerId = state.activePlayer
  const attacker = state.players[playerId].units.find(u => u.instanceId === attackerId)
  if (!attacker) throw new Error(`attack: no friendly unit ${attackerId}`)
  if (attacker.exhausted && !mayBeExhausted) throw new Error(`attack: unit ${attackerId} is exhausted`)

  // An attack made by an ability (Ambush) is part of resolving it: the abilities that triggered
  // alongside wait until the attack is over, and `endAttack` hands them back.
  state = holdTriggers(state, attackerId)

  // Attacking exhausts the attacker (CR 1.5.4d). It is "attacking" from here to the end of the attack,
  // before Restore and the On Attack abilities are read (Condemn blanks its host while it attacks).
  let next = updatePlayer({ ...state, attackingInstanceId: attackerId }, playerId, {
    units: state.players[playerId].units.map(u =>
      u.instanceId === attackerId ? { ...u, exhausted: true } : u,
    ),
  })

  // "…if no other units have attacked this phase" (Anakin's Podracer). Recorded as the attack is
  // declared, so a card reading it during its own combat has to leave itself out.
  next = recordUnitAttacked(next, attackerId)

  // "On Attack" abilities fire before combat damage; a raised choice suspends
  // the attack with the attacker keeping control, resuming at the On Defense stage.
  const before = next
  const attackerNow = next.players[playerId].units.find(u => u.instanceId === attackerId)!
  // Restore and "when a friendly / an enemy unit attacks" are the same event, so they join the same
  // batch, heard on both sides with the attacker's side first.
  const heard = { attackTarget: target, attackerInstanceId: attackerId, attackingPlayer: playerId }
  next = fireBatch(next, [
    ...collectUnitTriggers(next, 'onAttack', attackerNow, playerId, { attackTarget: target }),
    ...(unitKeywordValue(next, attackerNow, 'Restore') > 0 ? collectCardTriggers('onAttack', KEYWORD_RESTORE, playerId, attackerId) : []),
    ...[playerId, opponentOf(playerId)].flatMap(p =>
      [...collectPlayerTriggers(next, 'whenUnitAttacks', p, heard), ...collectUnitsTrigger(next, 'whenUnitAttacks', p, heard)]),
  ])
  if (batchOutstanding(before, next)) {
    return { ...next, pendingAttack: { attackerId, target, activePlayer: playerId, stage: 'onDefense', viaAmbush } }
  }
  return runAttackStages(next, attackerId, target, 'onDefense', viaAmbush)
}

/**
 * Run the pre-combat stages from `stage` onward and then deal the damage.
 * The On Defense stage may suspend (handing control to the defender); resumption picks
 * up from the stored stage. `state.activePlayer` is the attacker's controller here.
 */
function runAttackStages(state: GameState, attackerId: string, target: AttackTarget, stage: 'onDefense' | 'damage', viaAmbush = false, prevent: PreventionProgress = {}): GameState {
  const playerId = state.activePlayer
  const enemyId = opponentOf(playerId)

  if (stage === 'onDefense' && target.kind === 'unit') {
    const defender = state.players[enemyId].units.find(u => u.instanceId === target.instanceId)
    if (defender) {
      // The attacker is on the context, for "the attacker gets -2/-0" (Diplomatic Immunity). A second
      // defender (Darth Maul) is attacked by the same attack, so its On Defense joins the batch.
      const second = prevent.secondDefenderId ? state.players[enemyId].units.find(u => u.instanceId === prevent.secondDefenderId) : undefined
      const heard = { attackerInstanceId: attackerId, attackingPlayer: playerId }
      const afterDefense = fireBatch(state, [defender, ...(second ? [second] : [])].flatMap(d => collectUnitTriggers(state, 'onDefense', d, enemyId, heard)))
      if (batchOutstanding(state, afterDefense)) {
        // Hand control to the defender; resume at the damage stage.
        return { ...afterDefense, pendingAttack: { attackerId, target, activePlayer: playerId, stage: 'damage', viaAmbush, ...prevent }, activePlayer: enemyId }
      }
      return completeAttack(afterDefense, attackerId, target, viaAmbush, prevent)
    }
  }
  return completeAttack(state, attackerId, target, viaAmbush, prevent)
}

/**
 * What a suspended combat carries to its damage step. `preventAsked` are the units already offered a
 * prevention this combat (so a declined offer isn't re-raised on resume) and `prevented` those whose
 * damage was actually cancelled (The Mandalorian). The attacker's own On Attack choices set the other
 * two: the defender strikes first (The Stranger), and a second unit is attacked too (Darth Maul).
 */
interface PreventionProgress {
  preventAsked?: string[]
  prevented?: string[]
  defenderStrikesFirst?: boolean
  secondDefenderId?: string
  /** A hand card has been offered this attack on the base (Asajj Ventress), so it isn't offered again. */
  takeOverAsked?: boolean
}

/**
 * Offer a card in the attacker's controller's hand that may take over this attack on a base (Asajj
 * Ventress), before the attacker deals its damage. The attack waits at its damage step; once the
 * offer is answered it resumes with whichever unit is then the attacker.
 */
function offerBaseTakeOver(state: GameState, attacker: UnitState, target: AttackTarget, viaAmbush: boolean, power: number): GameState | undefined {
  const playerId = state.activePlayer
  if (power <= 0) return undefined
  for (const cardId of new Set(state.players[playerId].hand)) {
    const takeOver = getCardDefinition(cardId)?.takesOverBaseAttack
    if (!takeOver?.attacker(state, attacker)) continue
    const cost = takeOver.cost + aspectPenalty(state, playerId, takeOver.aspects)
    if (!canPay(state, playerId, cost)) continue
    const withChoice = pushChoice(state, {
      kind: 'mayPayThen', id: `takeOver-${cardId}-${state.instanceCounter}`, controller: playerId, cost,
      text: `reveal ${state.cards[cardId]?.name ?? cardId} from your hand and pay ${cost}: it enters play as the attacker, and ${state.cards[attacker.cardId]?.name ?? 'the attacker'} returns to its owner's hand`,
      then: { cardId, owner: playerId, step: TAKE_OVER_ATTACK, unit: attacker.instanceId },
    })
    return { ...withChoice, pendingAttack: { attackerId: attacker.instanceId, target, activePlayer: playerId, stage: 'damage', viaAmbush, takeOverAsked: true } }
  }
  return undefined
}

const TAKE_OVER_ATTACK = 'takeOverAttack'

/**
 * The offer's cost is paid: reveal the card, return the attacker to its owner's hand, and put the card
 * into play, exhausted, as the attacker. The suspended attack then deals its damage with the new unit.
 */
function takeOverAttack(state: GameState, owner: PlayerId, cardId: string, attackerId: string): GameState {
  if (!state.players[owner].hand.includes(cardId)) return state
  let next = returnUnitToHand(revealedFromHand(state, owner, [cardId]), attackerId)
  const hand = next.players[owner].hand
  next = updatePlayer(next, owner, { hand: hand.filter((_, i) => i !== hand.indexOf(cardId)) })
  const newId = `u${next.instanceCounter}`
  return handOverAttack(putUnitIntoPlay(next, owner, cardId, true), attackerId, newId)
}

/**
 * Deal the combat damage — calculated from the *current* (post-"On Defense")
 * state, per CR 6.3.4. The attacker or defender may have been defeated by an On
 * Defense ability, in which case the attack fizzles. Clears any transient
 * Support-granted keywords once the calculation that used them is done.
 */
function completeAttack(state: GameState, attackerId: string, target: AttackTarget, viaAmbush = false, prevent: PreventionProgress = {}): GameState {
  const playerId = state.activePlayer
  const enemyId = opponentOf(playerId)
  const attacker = state.players[playerId].units.find(u => u.instanceId === attackerId)
  // The attacker may have been defeated before damage (e.g. an On Defense ping).
  if (!attacker) return endAttack(checkWin(state), attackerId)

  // "While attacking a damaged unit …" (Marrok's Fiend Fighter) reads the defender's pre-combat damage.
  const targetUnit = target.kind === 'unit' ? state.players[enemyId].units.find(u => u.instanceId === target.instanceId) : undefined
  // The combat roles go into the ATTACKER's context as well as the defender's, so an aura aimed at
  // the attacker applies (Lando Calrissian, Electrostaff, Cassian Andor), and the defender's arena
  // comes with them (Retrofitted Airspeeder gets −1/−0 attacking a space unit).
  const attackerCtx = {
    attacking: true,
    attackingBase: target.kind === 'base',
    defenderDamaged: (targetUnit?.damage ?? 0) > 0,
    viaAmbush,
    ...(targetUnit ? { defenderArena: targetUnit.arena, combat: { attackerInstanceId: attackerId, defenderInstanceId: targetUnit.instanceId, viaAmbush } } : {}),
  }
  // A unit that can't deal combat damage (Betrayed Trust) still attacks, with nothing to deal. Babu Frik's
  // Droid deals its remaining HP instead of its power, for this attack only.
  const powerOf = (s: GameState, a: UnitState): number => unitDealsNoCombatDamage(s, a) ? 0
    : unitDealsCombatDamageByHp(s, a) ? Math.max(0, effectiveHp(s, a, attackerCtx) - a.damage)
      : effectivePower(s, a, attackerCtx)
  const attackerPower = powerOf(state, attacker)

  if (target.kind === 'base') {
    const takeOver = prevent.takeOverAsked ? undefined : offerBaseTakeOver(state, attacker, target, viaAmbush, attackerPower)
    if (takeOver) return takeOver
    // Through `dealDamageToBase` so base-damage prevention applies (At Attin Safety Droid);
    // the attack-end ctx reports what actually landed, not the raw power.
    const baseSource = { cardId: attacker.cardId, controller: playerId, instanceId: attackerId }
    const dealtToBase = baseDamageAfterPrevention(state, enemyId, attackerPower, baseSource)
    let next = dealDamageToBase(state, enemyId, attackerPower, baseSource, { attackerInstanceId: attackerId })
    next = recordBaseAttacked(next, enemyId, attackerId) // "your base was attacked this phase" (Greef Karga, Qui-Gon Jinn)
    // "When an enemy unit attacks your base" (Kachirho Militia) — the attacked player's units react.
    next = fireBatch(next, collectUnitsTrigger(next, 'whenEnemyAttacksBase', enemyId, { attackerInstanceId: attackerId }))
    next = consumeAdvantage(next, playerId, attackerId) // the attack completed
    next = fireAttackEnd(next, playerId, attackerId, { attackTarget: target, combatDamageToBase: dealtToBase })
    return endAttack(checkWin(next), attackerId)
  }

  const defenderBefore = state.players[enemyId].units.find(u => u.instanceId === target.instanceId)
  // The defender may have been defeated before damage → the attack fizzles.
  if (!defenderBefore) {
    let next = consumeAdvantage(state, playerId, attackerId)
    next = fireAttackEnd(next, playerId, attackerId, { attackTarget: target, combatDamageToBase: 0, defenderDefeated: true, combatDamageToDefender: 0 })
    return endAttack(checkWin(next), attackerId)
  }

  // Saboteur: when this unit attacks, defeat the defending unit's Shields before combat damage
  // (CR 6.3.2b) — not optional, so a shield can't soak the hit. (Sentinel-ignoring is in legalMoves.)
  const saboteur = unitHasKeyword(state, attacker, 'Saboteur')
  let preCombat = saboteur && hasToken(defenderBefore.upgrades, TOKEN_SHIELD)
    ? defeatTokensOn(state, enemyId, defenderBefore.instanceId, TOKEN_SHIELD)
    : state
  // A second unit attacked by the same attack (Darth Maul), while it is still there to be attacked.
  const secondId = prevent.secondDefenderId !== defenderBefore.instanceId ? prevent.secondDefenderId : undefined
  const secondBefore = secondId ? preCombat.players[enemyId].units.find(u => u.instanceId === secondId) : undefined
  if (secondBefore && saboteur && hasToken(secondBefore.upgrades, TOKEN_SHIELD)) preCombat = defeatTokensOn(preCombat, enemyId, secondBefore.instanceId, TOKEN_SHIELD)
  const defender = preCombat.players[enemyId].units.find(u => u.instanceId === target.instanceId)!
  const second = secondBefore ? preCombat.players[enemyId].units.find(u => u.instanceId === secondBefore.instanceId) : undefined
  const defenders = second ? [defender, second] : [defender]

  // Combat-conditional auras (Grogu) apply to the defender during damage resolution. `viaAmbush`
  // travels with the roles, since a card can read it about someone else's attack (Enfys Nest).
  const combatWith = (d: UnitState) => ({ attackerInstanceId: attackerId, defenderInstanceId: d.instanceId, viaAmbush })
  const defenderCtxOf = (d: UnitState) => ({ combat: combatWith(d), defending: true }) // Palace Chef Droid: "+X while defending"
  const counterOf = (d: UnitState): number => (unitDealsNoCombatDamage(preCombat, d) ? 0 : effectivePower(preCombat, d, defenderCtxOf(d)))

  // Overwhelm: excess combat damage beyond the defender's remaining HP hits the
  // defending player's base (CR 1.9.11). A shielded defender takes no damage, so
  // there is no excess to trample.
  const remainingOf = (d: UnitState): number => effectiveHp(preCombat, d, defenderCtxOf(d)) - d.damage
  const remainingHp = remainingOf(defender)
  // The attacker's context, because Overwhelm can be gained for this combat alone (First Legion
  // Snowtrooper gains it while attacking a damaged unit).
  const overwhelms = unitHasKeyword(preCombat, attacker, 'Overwhelm', attackerCtx)
  const tramples = (d: UnitState): boolean => overwhelms && !hasToken(d.upgrades, TOKEN_SHIELD) && !unitNegatesOverwhelm(preCombat, d)

  // Simultaneous combat damage (CR 1.9.10) — flagged as combat damage for whenDefeated. The
  // stat context goes through so combat-only debuffs count in the defeat check (Scion Shuttle).
  // Combat damage is attributed to the unit dealing it, so "damage dealt by friendly Underworld
  // cards is unpreventable" can see where it came from (Gorian Shard's Corsair).
  const attackerSource = { cardId: attacker.cardId, controller: playerId, instanceId: attackerId }
  const sourceOf = (d: UnitState) => ({ cardId: d.cardId, controller: enemyId, instanceId: d.instanceId })

  // Damage prevention (The Mandalorian) is settled HERE — after the powers are known but
  // before anything is committed — so the logic below (first strike, Overwhelm, attack-end) still
  // sees correct values. Nothing has been written to `next` yet, so suspending and re-running this
  // whole function on resume is safe. Each side is asked at most once per combat (`preventAsked`).
  const asked = prevent.preventAsked ?? []
  const prevented = prevent.prevented ?? []
  // Maul: the defender's damage to him goes to the unit he chose, for this attack. Still combat damage,
  // dealt by the defender, and prevented or soaked by the unit it now lands on.
  const counterTargetId = damageRecipient(preCombat, attacker.instanceId)
  for (const [targetId, amount, dmgSource] of [
    ...defenders.map(d => [d.instanceId, attackerPower, attackerSource] as const),
    ...defenders.map(d => [counterTargetId, counterOf(d), sourceOf(d)] as const),
  ]) {
    if (amount <= 0 || asked.includes(targetId)) continue
    const offer = preventionOffer(preCombat, targetId, dmgSource)
    if (!offer) continue
    const withChoice = pushChoice(preCombat, {
      kind: 'mayPreventDamage',
      id: `prevent-${targetId}-${preCombat.instanceCounter}`,
      controller: offer.controller,
      preventerId: offer.preventerId,
      targetId,
      amount,
      source: dmgSource,
      combat: true,
      ...(offer.costTargets ? { costTargets: offer.costTargets } : {}),
      ...(offer.costText ? { costText: offer.costText } : {}),
    })
    return {
      ...withChoice,
      pendingAttack: {
        attackerId, target, activePlayer: playerId, stage: 'damage', viaAmbush, preventAsked: [...asked, targetId], prevented,
        ...(prevent.defenderStrikesFirst ? { defenderStrikesFirst: true } : {}), ...(secondId ? { secondDefenderId: secondId } : {}),
      },
      // The unit's own controller decides; hand them control and come back to the attacker after.
      ...(offer.controller === playerId ? {} : { activePlayer: offer.controller, pendingResumeActive: playerId }),
    }
  }
  const damageTo = (id: string, amount: number) => (prevented.includes(id) ? 0 : amount)

  // Every application defers: the units die to the same damage step, so their abilities are one
  // simultaneous batch and the drain waits until all have been collected.
  const strike = (s: GameState, power: number): GameState => defenders.reduce((acc, d) =>
    applyUnitDamage(acc, enemyId, new Map([[d.instanceId, damageTo(d.instanceId, power)]]), true, defenderCtxOf(d), attackerSource, true), s)
  // Only the attacker itself is "attacking" for the defeat check and "defeated while attacking".
  const strikeBack = (s: GameState): GameState => defenders.reduce((acc, d) => {
    const counterCtx = counterTargetId === attacker.instanceId ? { combat: combatWith(d), attacking: true, viaAmbush } : {}
    return applyUnitDamage(acc, playerId, new Map([[counterTargetId, damageTo(counterTargetId, counterOf(d))]]), true, counterCtx, sourceOf(d), true)
  }, s)
  let next: GameState
  let power = attackerPower
  // "Deals combat damage after the other unit" (Greedo): an attacker that does is struck first, and a
  // defender that does lets the attacker strike first. Both at once cancel out to simultaneous damage.
  const attackerLast = unitDealsDamageLast(preCombat, attacker)
  const defenderLast = defenders.some(d => unitDealsDamageLast(preCombat, d))
  if (prevent.defenderStrikesFirst || (attackerLast && !defenderLast)) {
    // "You may have the defending unit deal combat damage before this unit" (The Stranger): the attacker
    // then strikes with what the hit left it (Grit counts the damage just taken), or not at all if the
    // hit defeated it.
    next = strikeBack(preCombat)
    const survivor = next.players[playerId].units.find(u => u.instanceId === attackerId)
    power = survivor ? powerOf(next, survivor) : 0
    if (survivor) next = strike(next, power)
  } else {
    next = strike(preCombat, power)
    // "Deals combat damage before the defender" (Carson Teva): a defender defeated by that
    // damage never strikes back. Without it, damage is simultaneous (CR 1.9.10) and both still land.
    const defenderSurvived = next.players[enemyId].units.some(u => u.instanceId === defender.instanceId)
    const attackerFirst = unitDealsDamageFirst(preCombat, attacker, { defender }) || (defenderLast && !attackerLast)
    if (defenderSurvived || !attackerFirst) next = strikeBack(next)
  }
  // What actually landed, for "if this unit dealt combat damage": a Shield or a prevention can soak
  // the whole hit, and then no damage was dealt at all. A defender the hit defeated took all of it.
  const defenderAfter = next.players[enemyId].units.find(u => u.instanceId === defender.instanceId)
  const dealtToDefender = defenderAfter ? defenderAfter.damage - defender.damage : damageTo(defender.instanceId, power)
  const overwhelmExcess = defenders.reduce((sum, d) => sum + (tramples(d) ? Math.max(0, power - remainingOf(d)) : 0), 0)
  // The damage step is complete, so the batch it fired can be ordered and resolved.
  next = drainTriggers(next)

  // Overwhelm excess also goes through base-damage prevention.
  const overwhelmDealt = overwhelmExcess > 0 ? baseDamageAfterPrevention(next, enemyId, overwhelmExcess, attackerSource) : 0
  // Overwhelm excess is still the attacker's combat damage to the base, so it reads as such on both
  // sides (Moff Gideon's surcharge, Populist Advisor's Sentinel).
  if (overwhelmExcess > 0) next = dealDamageToBase(next, enemyId, overwhelmExcess, attackerSource, { attackerInstanceId: attackerId })

  // Wipe Them Out: the same excess may be aimed at another unit in the arena instead of the base.
  const spillExcess = Math.max(0, damageTo(defender.instanceId, power) - remainingHp)
  if (spillExcess > 0 && unitSpillsExcessToUnit(preCombat, attacker)) {
    const targets = inPlayUnits(next)
      .filter(u => u.arena === attacker.arena && u.instanceId !== defender.instanceId)
      .map(u => u.instanceId)
    if (targets.length > 0) {
      next = pushChoice(next, { kind: 'selectDamageTarget', id: `${attackerId}-spill`, controller: playerId, amount: spillExcess, unitTargets: targets, baseTargets: [], optional: true, source: attackerSource })
    }
  }

  // Both units completed a combat — spend any Advantage on the survivors.
  next = consumeAdvantage(next, playerId, attackerId)
  for (const d of defenders) next = consumeAdvantage(next, enemyId, d.instanceId)
  // Pass the pre-combat attacker so its "When Attack Ends" fires even if it was defeated. With two
  // defenders (Darth Maul), "attacks and defeats a unit" reads the first that was defeated.
  const defeated = defenders.find(d => !next.players[enemyId].units.some(u => u.instanceId === d.instanceId))
  const defenderDefeated = defeated !== undefined
  // "Attacks and defeats a unit" cards read the unit itself (its cost, Drengir Spawn) and what the
  // hit had left over past its remaining HP (Blizzard Assault AT-AT).
  const defeatedCtx = defeated ? { defeatedDefender: defeated, excessCombatDamage: Math.max(0, damageTo(defeated.instanceId, power) - remainingOf(defeated)) } : {}
  next = fireAttackEnd(next, playerId, attackerId, { attackTarget: target, combatDamageToBase: overwhelmDealt, defenderDefeated, combatDamageToDefender: dealtToDefender, ...defeatedCtx }, attacker)
  return endAttack(checkWin(next), attackerId)
}

/**
 * A base with damage ≥ HP defeats its owner (CR 1.9.7, 3.2.5). Both bases are
 * evaluated so that if a single action defeats both at once the game is a draw
 * rather than awarding the win to whichever was checked first.
 */
/** Every unit in play, both sides. */
/** "Deal that much damage to this unit", once a healing distribution ends. */
function finishHealing(state: GameState, damageUnit: string | undefined, healed: number): GameState {
  return healed > 0 && damageUnit && findUnit(state, damageUnit) ? checkWin(dealDamageToUnit(state, damageUnit, healed)) : state
}

/**
 * Run an indirect-damage follow-up once the whole amount is spent, read off what actually got hit
 * (Guerilla Soldier, Kimoglia Heavy Fighter, Tactical Heavy Bomber). A no-op with no `then`.
 */
function finishIndirectDamage(state: GameState, then: IndirectDamageFollowUp | undefined, unitsDamaged: string[], baseDamaged: boolean): GameState {
  if (!then) return state
  let next = state
  if (then.readyIfBaseDamaged && baseDamaged) next = readyUnit(next, then.readyIfBaseDamaged)
  if (then.drawIfBaseDamaged && baseDamaged) next = drawCards(next, then.drawIfBaseDamaged, 1)
  if (then.exhaustUnitsDamaged) for (const id of unitsDamaged) next = exhaustUnit(next, id)
  return next
}

/** Resume an ability at its card's `ifYouDo` hook, with what the answered choice settled. */
function runIfYouDo(state: GameState, then: IfYouDo, settled: { targetInstanceId?: string; cardChosen?: string; handIndex?: number; upgradeChosen?: UpgradeRef; playerChosen?: PlayerId; arenaChosen?: Arena; optionIndex?: number; nameChosen?: string; disclosed?: string[] } = {}): GameState {
  // A deploy's discard cost belongs to the engine, not the card, so it resumes here rather than in the card's hook.
  if (then.step?.startsWith(DEPLOY_DISCARD) && settled.handIndex !== undefined) {
    const left = Number(then.step.slice(DEPLOY_DISCARD.length)) - 1
    return deployAfterDiscards(discardFromHand(state, then.owner, settled.handIndex), then.owner, left)
  }
  // So does taking over an attack on a base (Asajj Ventress): it rewrites the attack in progress.
  if (then.step === TAKE_OVER_ATTACK && then.unit) return checkWin(takeOverAttack(state, then.owner, then.cardId, then.unit))
  // Attributed like the ability it resumes, so "if you do, deal 2 damage" is dealt by that card.
  return checkWin(resumeAbility(state, then, settled))
}

function inPlayUnits(state: GameState): UnitState[] {
  return [...state.players.player.units, ...state.players.opponent.units]
}

/**
 * Run one branch of a "Choose one:" event. Modes are named rather than carrying their own effect,
 * because a pending choice is plain JSON and can't hold a function.
 */
function applyChosenMode(state: GameState, owner: PlayerId, mode: string | undefined, choiceId = 'mode'): GameState {
  switch (mode) {
    case 'healBase': // Choose Your Path — with a Force unit
      return healBase(state, owner, 5)
    case 'mandoToken': { // Choose Your Path — with a Mandalorian unit
      const tokenId = `u${state.instanceCounter}`
      return giveToken(createTokenUnit(state, owner, TOKEN_MANDALORIAN), tokenId, TOKEN_ADVANTAGE, owner)
    }
    case 'readyResource': // Leia Organa — "either ready a resource or exhaust a unit"
      return readyResource(state, owner)
    case 'exhaustUnit': {
      // The other half of Leia's choice, and of Jyn Erso's. Having picked it, the exhaust is mandatory.
      const targets = inPlayUnits(state).map(u => u.instanceId)
      return targets.length ? pushChoice(state, { kind: 'mayExhaustUnit', id: `${choiceId}-exhaust`, controller: owner, targets }) : state
    }
    case 'giveExperience': {
      // Jyn Erso — "either give an Experience token to a unit or exhaust a unit". Mandatory once picked.
      const targets = inPlayUnits(state).map(u => u.instanceId)
      return targets.length ? pushChoice(state, { kind: 'mayGiveTokens', id: `${choiceId}-exp`, controller: owner, token: TOKEN_EXPERIENCE, count: 1, targets, optional: false }) : state
    }
    // Latts Razzi — "give a Shield token or an Experience token to this unit. Then, she deals damage
    // equal to her power to an enemy ground unit." The token lands first, so it counts toward her power.
    case 'lattsShield':
    case 'lattsExperience': {
      const self = choiceId
      const token = mode === 'lattsShield' ? TOKEN_SHIELD : TOKEN_EXPERIENCE
      const next = giveToken(state, self, token)
      const her = findUnit(next, self)?.unit
      if (!her) return next
      const targets = state.players[opponentOf(owner)].units.filter(u => u.arena === 'ground').map(u => u.instanceId)
      return targets.length
        ? pushChoice(next, { kind: 'selectDamageTarget', id: `${choiceId}-hit`, controller: owner, amount: effectivePower(next, her), unitTargets: targets, baseTargets: [] })
        : next
    }
    // Watto — "an opponent chooses one": the chooser is the opponent, so both outcomes land on the
    // other side of the table, which is why these read `opponentOf(owner)` where the others read `owner`.
    case 'wattoExperience': {
      const wattoOwner = opponentOf(owner)
      const targets = state.players[wattoOwner].units.map(u => u.instanceId)
      return targets.length ? pushChoice(state, { kind: 'mayGiveTokens', id: `${choiceId}-exp`, controller: wattoOwner, token: TOKEN_EXPERIENCE, count: 1, targets, optional: false }) : state
    }
    case 'wattoDraw':
      return drawCards(state, opponentOf(owner), 1)
    default:
      return state
  }
}

function checkWin(state: GameState): GameState {
  const defeated = (id: PlayerId): boolean => {
    const base = state.players[id].base
    return base.damage >= (state.cards[base.cardId]?.hp ?? 0)
  }
  const playerLost = defeated('player')
  const opponentLost = defeated('opponent')
  // Anything still waiting is discarded with the win. CR 6.6.2: a player on 0 remaining HP "cannot take
  // any actions, and cannot resolve any abilities or effects", and CR 1.16.5 ranks base defeat first
  // among the state-based situations that pre-empt waiting triggers. Leaving a choice pending would
  // strand it: `legalMoves` returns nothing for a decided game, so it could never be answered.
  const decided = (winner: GameState['winner']): GameState =>
    ({ ...state, winner, pendingChoices: undefined })
  if (playerLost && opponentLost) return decided('draw')
  if (playerLost) return decided('opponent')
  if (opponentLost) return decided('player')
  return state
}

// ---------------------------------------------------------------------------
// Regroup phase (CR 5.5): draw 2 → each player may resource 1 → ready all
// ---------------------------------------------------------------------------

const REGROUP_DRAW = 2
/**
 * Drawing from an empty deck deals 3 damage to the drawing player's base per
 * missed card. (CR 8.6 Empty Deck — section absent from the docs PDF; this is
 * the standard rule. Flagged for verification against the full CR.)
 */
const EMPTY_DECK_DAMAGE = 3

/**
 * A card id that names nothing, used for the resource a simulated regroup takes.
 *
 * Inert rather than merely unused: every site that reads a resource's identity looks it up in
 * `state.cards` and guards the miss (`resourceUpgradeCandidates`, `validUpgradeTargets`,
 * `attachResourceUpgrade`), so an unknown id can never be played out of the resource row. Putting the
 * REAL card there would be both a leak and a fake capability, since a search could then play an
 * upgrade off a resource it should not have seen.
 */
export const UNSEEN_CARD = '__unseen__'

/** See `GameState.simulatedRegroup` for what this models and why. */
function simulatedRegroupFor(state: GameState, id: PlayerId): GameState {
  const p = state.players[id]
  const count = regroupDrawCount(state, id)
  const missed = Math.max(0, count - p.deck.length)
  const taken = count - missed
  return updatePlayer(state, id, {
    deck: p.deck.slice(taken),
    // Drawn face down: the SIZE is public and the draw is deterministic, so modelling it is honest,
    // while the identities stay unreadable. Every consumer already guards on an unknown id, so these
    // are unplayable and unpriced rather than special-cased.
    hand: [...p.hand, ...Array.from({ length: taken }, () => UNSEEN_CARD)],
    base: missed === 0 ? p.base : { ...p.base, damage: p.base.damage + missed * EMPTY_DECK_DAMAGE },
  })
}

/** How many cards `id` draws at regroup: 2, plus "draw 1 more" from each unit they control (Admiral Holdo). */
function regroupDrawCount(state: GameState, id: PlayerId): number {
  return state.players[id].units.reduce((n, u) =>
    n + abilityCardIds(state, u).reduce((m, cardId) => m + (getCardDefinition(cardId)?.extraRegroupDraw ?? 0), 0), REGROUP_DRAW)
}

function drawForRegroup(state: GameState, id: PlayerId): GameState {
  if (state.simulatedRegroup === true) return simulatedRegroupFor(state, id)
  // Draw through the shared primitive rather than building the hand inline, so "when you draw 1
  // or more cards" fires — Axe Woves' text calls the regroup draw out explicitly. `drawCards`
  // takes what it can and no-ops on an empty deck, so the shortfall is counted here.
  const count = regroupDrawCount(state, id)
  const missed = Math.max(0, count - state.players[id].deck.length)
  const next = drawCards(state, id, count)
  if (missed === 0) return next
  note(next, { kind: 'damage', on: id, amount: missed * EMPTY_DECK_DAMAGE })
  const p = next.players[id]
  return updatePlayer(next, id, { base: { ...p.base, damage: p.base.damage + missed * EMPTY_DECK_DAMAGE } })
}

/** Clear every unit's Hidden state — it lasts only until the next phase. */
function clearHidden(state: GameState): GameState {
  let next = state
  for (const id of ['player', 'opponent'] as PlayerId[]) {
    const units = next.players[id].units
    if (units.some(u => u.hidden)) {
      next = updatePlayer(next, id, { units: units.map(u => (u.hidden ? { ...u, hidden: false } : u)) })
    }
  }
  return next
}

/**
 * State-based unit defeats: defeat any unit whose damage now meets its HP — e.g. after a
 * "this phase" HP buff expires at regroup, a unit only that buff kept alive dies. Runs each side
 * through the normal defeat path (`applyUnitDamage` with no new damage), so discards, leader
 * return and `whenDefeated` all fire.
 */
function sweepUnitDefeats(state: GameState): GameState {
  // Both sides are swept by the same state-based check, so units dying on either side die together and
  // their abilities are one batch to order (CR 1.16). Deferred, then drained once.
  let next = applyUnitDamage(state, 'player', new Map(), false, {}, undefined, true)
  next = applyUnitDamage(next, 'opponent', new Map(), false, {}, undefined, true)
  return drainTriggers(next)
}

function enterRegroup(state: GameState): GameState {
  // "This phase" buffs expire and per-phase tracking resets as the phase changes; a unit
  // that the expired buff was keeping alive is then defeated as a state-based check. Unused
  // "next unit you play this phase" grants (Sabine) also lapse at the phase boundary.
  let next: GameState = clearNextUnitGrants(resetPhaseEvents(clearLastingEffects(clearHidden({ ...state, phase: 'regroup', consecutivePasses: 0 }))))
  // "At the start of the regroup phase, its owner takes control of it" (Rehabilitation) — before
  // anything readies, so the owner has it available for the next action phase.
  next = returnControlledUnits(next, true)
  // Cards' own "at the start of the regroup phase" effects (Sneak Attack, Final Showdown). A "next time
  // you take the initiative this phase" that never came lapses with the phase.
  next = runDelayed(next, 'regroupStart')
  if (next.winner !== null) return next
  next = dropDelayed(next, e => e.when === 'takeInitiative')
  next = sweepUnitDefeats(next)
  // "When the regroup phase starts" abilities (e.g. Alphabet Squadron U-Wing), which come before the
  // draw step: Foresight's "(before drawing cards)" says so outright.
  next = checkWin(fireForAllUnits(next, 'whenRegroupStarts'))
  if (next.winner !== null) return next
  next = { ...next, regroupResourced: { player: false, opponent: false } }
  // A search crosses the boundary in ONE step. The resource is already taken for both sides, and the
  // choice must not be offered, since deciding the opponent's would mean reading their hand, so the
  // draw does not wait for it. `startNextRound` still hands the turn to whoever owes a
  // `whenRegroupStarts` choice.
  if (next.simulatedRegroup === true) {
    next = checkWin(drawForRegroup(drawForRegroup(next, 'player'), 'opponent'))
    return next.winner !== null ? next : startNextRound(next)
  }
  // The draw waits for every choice those abilities raised; `resumeAfterChoice` runs it once they drain.
  if (hasPendingChoices(next)) return handRegroupTurn({ ...next, pendingRegroupDraw: true })
  return regroupDraw(next)
}

/** The regroup phase's draw step: both players draw, then resourcing begins. */
function regroupDraw(state: GameState): GameState {
  const next = checkWin(drawForRegroup(drawForRegroup({ ...state, pendingRegroupDraw: undefined }, 'player'), 'opponent'))
  return next.winner !== null ? next : handRegroupTurn(next)
}

/**
 * Who acts next in the regroup phase. Its abilities fire for BOTH players' units, and a choice belongs to
 * the card's controller whichever side that is. Resourcing starts with the initiative holder, but if
 * the only pending choice is the other player's, handing them the turn is the only way it can be
 * answered: `choiceMoves` offers the active player's choices alone, so otherwise the regroup phase has
 * no legal move at all and the game hangs (#365). `resumeAfterChoice` hands back once the queue drains.
 */
function handRegroupTurn(state: GameState): GameState {
  const pending = state.pendingChoices ?? []
  const answerable = pending.some(c => c.controller === state.initiative) || pending.length === 0
  return { ...state, activePlayer: answerable ? state.initiative : pending[0].controller }
}

function regroupChoice(state: GameState, handIndex: number | null): GameState {
  const playerId = state.activePlayer
  if (state.regroupResourced[playerId]) {
    throw new Error(`regroup: ${playerId} has already chosen`)
  }

  let next = state
  if (handIndex !== null) {
    next = afterResourcing(updatePlayer(state, playerId, addResourceFromHand(state.players[playerId], handIndex)), playerId)
  }
  next = { ...next, regroupResourced: { ...next.regroupResourced, [playerId]: true } }

  const other = opponentOf(playerId)
  if (!next.regroupResourced[other]) {
    return { ...next, activePlayer: other }
  }
  return readyStep(next)
}

/** The ready step, once a player under a ready limit has chosen which units ready (Count Dooku). */
function readyStep(state: GameState): GameState {
  const asked = askReadyLimits(state)
  return hasPendingChoices(asked) ? handRegroupTurn({ ...asked, pendingReadyStep: true }) : finishReadyStep(asked)
}

function finishReadyStep(state: GameState): GameState {
  const next = { ...state, pendingReadyStep: undefined }
  // "There is an additional regroup phase after the first regroup phase each round" (Max Rebo): this
  // one's ready step, then a second regroup phase, once a round. Round effects outlast both.
  if (next.extraRegroupRound !== next.round && extraRegroupDue(next)) {
    const readied = readyEverything(readyEverything(next, 'player'), 'opponent')
    return enterRegroup({ ...readied, regroupReadyPicks: undefined, extraRegroupRound: next.round })
  }
  return startNextRound(next)
}

/** The card limiting how many of `id`'s units ready in the regroup phase, if an enemy unit has one (Count Dooku). */
function regroupReadyLimiter(state: GameState, id: PlayerId): string | undefined {
  const opp = opponentOf(id)
  for (const u of state.players[opp].units) {
    const cardId = abilityCardIds(state, u, opp).find(c => getCardDefinition(c)?.limitsOpponentRegroupReady)
    if (cardId) return cardId
  }
  return undefined
}

/** Whether `u` readies in the regroup ready step, before any limit on how many may. */
function readiesInRegroupStep(state: GameState, u: UnitState): boolean {
  // "This unit doesn't ready during the regroup phase unless its power is 4 or more" (Rampart): it
  // stays exhausted, and its "when this unit readies" abilities do not fire, because it did not.
  return !unitCannotReady(state, u)
    && !(state.lastingEffects ?? []).some(e => e.skipsRegroupReady && e.targetInstanceId === u.instanceId) // Carbonite Chamber
    && abilityCardIds(state, u).every(cardId => getCardDefinition(cardId)?.readiesInRegroup?.(state, u) ?? true)
}

/** For a player under a ready limit, each arena where more than 1 unit would ready, with those units. */
function limitedArenas(state: GameState, id: PlayerId): { arena: 'ground' | 'space'; units: UnitState[] }[] {
  if (!regroupReadyLimiter(state, id)) return []
  const waiting = state.players[id].units.filter(u => u.exhausted && readiesInRegroupStep(state, u))
  return (['ground', 'space'] as const)
    .map(arena => ({ arena, units: waiting.filter(u => u.arena === arena) }))
    .filter(a => a.units.length > 1)
}

/** Ask each limited player which unit of each over-full arena readies (Count Dooku). */
function askReadyLimits(state: GameState): GameState {
  let next = state
  for (const id of ['player', 'opponent'] as PlayerId[]) {
    const limiter = regroupReadyLimiter(state, id)
    for (const { arena, units } of limitedArenas(state, id)) {
      next = pushChoice(next, {
        kind: 'selectUnitThen', id: `regroupReady-${id}-${arena}`, controller: id, targets: units.map(u => u.instanceId),
        text: `choose the 1 ${arena} unit that readies`, intent: 'help', then: { cardId: limiter!, owner: id, step: 'regroupReady' },
      })
    }
  }
  return next
}

/**
 * The units a ready limit holds back: all but one per over-full arena, the one chosen, or where no
 * choice was put (a simulated regroup) the strongest.
 */
function heldByReadyLimit(state: GameState, id: PlayerId): Set<string> {
  const held = new Set<string>()
  for (const { units } of limitedArenas(state, id)) {
    const kept = units.find(u => state.regroupReadyPicks?.includes(u.instanceId))
      ?? units.reduce((best, u) => (effectivePower(state, u) > effectivePower(state, best) ? u : best))
    for (const u of units) if (u !== kept) held.add(u.instanceId)
  }
  return held
}

/** Whether a unit in play calls for a second regroup phase this round (Max Rebo). */
function extraRegroupDue(state: GameState): boolean {
  return (['player', 'opponent'] as PlayerId[]).some(owner =>
    state.players[owner].units.some(u => abilityCardIds(state, u, owner).some(id => getCardDefinition(id)?.extraRegroupPhase)))
}

function readyEverything(state: GameState, id: PlayerId): GameState {
  const p = state.players[id]
  const readied = readyAllResources(p)
  const held = heldByReadyLimit(state, id)
  const readies = (u: UnitState) => readiesInRegroupStep(state, u) && !held.has(u.instanceId)
  const justReadied = p.units.filter(u => u.exhausted && readies(u)).map(u => u.instanceId)
  const next = updatePlayer(state, id, {
    resources: readied.resources,
    // Ready units and clear what is tracked per round: once-per-round action abilities, and the
    // upgrades played onto each unit (Guardian of the Whills).
    units: p.units.map(u => (u.exhausted || u.usedAbilities || u.upgradesPlayedThisRound
      ? { ...u, exhausted: u.exhausted && !readies(u), usedAbilities: undefined, upgradesPlayedThisRound: undefined }
      : u)),
    leader: p.leader.exhausted ? { ...p.leader, exhausted: false } : p.leader,
  })
  // "When this unit readies" abilities: everything readies at once, so one batch, which "when you
  // ready cards during the regroup phase" joins on every unit, readied or not (Millennium Falcon).
  return fireBatch(next, [
    ...justReadied.flatMap(instanceId => {
      const unit = next.players[id].units.find(u => u.instanceId === instanceId)
      return unit ? collectUnitTriggers(next, 'whenReadies', unit, id) : []
    }),
    ...collectUnitsTrigger(next, 'whenReadyStep', id),
  ])
}

/** Whoever decides the first pending choice — the initiative holder if they have one
 *  (they resolve first), else the other player; the initiative holder otherwise. */
function firstDecider(state: GameState, initiative: PlayerId): PlayerId {
  const choices = state.pendingChoices ?? []
  if (choices.length === 0) return initiative
  return choices.some(c => c.controller === initiative) ? initiative : opponentOf(initiative)
}

/**
 * Run and drop the delayed effects due `when` (for `owner` only, when given), each by its card's
 * `delayed` hook. They are dropped before any runs, so an effect can never fire twice.
 */
function runDelayed(state: GameState, when: DelayedEffect['when'], owner?: PlayerId): GameState {
  const due = (e: DelayedEffect) => e.when === when && (owner === undefined || e.owner === owner)
  const ready = (state.delayedEffects ?? []).filter(due)
  if (ready.length === 0) return state
  return checkWin(ready.reduce((acc, e) => getCardDefinition(e.cardId)?.delayed?.(acc, e) ?? acc, dropDelayed(state, due)))
}

function dropDelayed(state: GameState, drop: (e: DelayedEffect) => boolean): GameState {
  if (!(state.delayedEffects ?? []).some(drop)) return state
  const kept = state.delayedEffects!.filter(e => !drop(e))
  return { ...state, delayedEffects: kept.length > 0 ? kept : undefined }
}

function startNextRound(state: GameState): GameState {
  let next: GameState = { ...readyEverything(readyEverything(state, 'player'), 'opponent'), regroupReadyPicks: undefined }
  // "This round (including during the regroup phase)" ends once the ready step has passed.
  next = clearRoundEffects(next)
  next = resetPhaseEvents(next) // a fresh action phase begins
  // "At the start of the next action phase" (The Eye of Aldhani): its choices, like a whenReadies
  // choice, are answered before play begins.
  next = runDelayed(next, 'actionPhaseStart')
  // "When the action phase starts" (Beast Lair), on the same boundary and for the same reason.
  next = checkWin(fireForAllUnits(next, 'whenActionPhaseStarts'))
  next = {
    ...next,
    phase: 'action',
    round: state.round + 1,
    consecutivePasses: 0,
    initiativeTakenBy: null, // counter flips back to available (CR 1.12.2b)
    regroupResourced: { player: false, opponent: false },
    // A whenReadies choice (e.g. The Conflict Within) is resolved before play begins.
    activePlayer: firstDecider(next, next.initiative),
    ...(hasPendingChoices(next) ? { pendingRoundStart: true } : {}),
  }
  return next
}
