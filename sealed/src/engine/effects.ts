import type { CaptureHolder, CapturedCard, DamageDealt, DamageSource, DiscardedFrom, GameState, IfYouDo, NextUnitGrant, PendingTrigger, PlayerId, ResourceState, TriggerContext, UnitState, UpgradeAttachment, UsedAbility } from './types'
import { note, unitRef } from './journal'
import { baseHostId, upgradeSideId, baseHostOwner, opponentOf, updatePlayer, pushChoice, recordBaseDamagedBy, recordBaseDamaged, recordCardsDrawn, recordDiscarded, recordTokenCreated, recordTokenUpgradeGiven, recordUpgradeDefeated, recordUnitEntered, recordUnitHealed, recordBaseHealed, recordUnitLeftPlay, baseAbilityCardIds, physicalCardOf } from './types'
import { TOKEN_SHIELD } from './tokenUpgrades'
import { isTokenCard } from './tokenUnits'
import type { TriggerPoint, ProtectedAction } from './abilities'
import { abilityCardIds, getCardDefinition, collectArrivalTriggers, collectCardTriggers, collectPlayerTriggers, collectUnitTriggers } from './abilities'
import { enqueueTriggers, drainTriggers } from './triggerQueue'

/**
 * Run one event's triggered abilities: enqueue them as a batch and drain as far as they go.
 *
 * The single way an event fires its abilities. Collecting first is what lets the controller order the
 * batch (CR 7.6.9-7.6.10) and lets each ability resolve **fully** before the next begins (CR 7.6.12),
 * so an ability that resolves later sees the board as the earlier ones left it, rather than a board
 * snapshotted when the event happened.
 *
 * Nothing owed means nothing to do: draining an empty batch would resolve whatever an OUTER batch
 * still owes, at a point that is not its turn.
 */
export function fireBatch(state: GameState, owed: PendingTrigger[], sameEvent = false): GameState {
  return owed.length === 0 ? state : drainTriggers(enqueueTriggers(state, owed, sameEvent))
}

/**
 * "Use that ability again": run each handle `whenAbilityUsed` gave (`UsedAbility`) as a fresh batch, so
 * the ability reads the board as it now is and raises its own choices again. Going through the queue
 * also makes the second run a use in its own right, which a card that limits itself has to allow for.
 */
export function runAbilitiesAgain(state: GameState, used: UsedAbility[]): GameState {
  return fireBatch(state, used.map((u, i) => ({ ...u, id: `again${i}-${u.sourceInstanceId ?? u.cardId}-${u.cardId}-${u.abilityIndex}`, layer: 0 })))
}

/**
 * "Then, ...": owe the rest of an ability (its card's `ifYouDo` at `then`) until everything it has
 * raised so far has resolved, however many choices deep that goes ("choose two, in any order": the
 * second choice waits for the first mode's own picks). Queued as a trigger entry, because the queue
 * already resolves nothing while a choice is open; it is drained by whatever answers the last one.
 *
 * Inside a choice's own continuation, chain the next choice directly instead. Two of these owed at
 * once would nest the second under the first and resolve it first.
 */
export function thenAfterChoices(state: GameState, then: IfYouDo): GameState {
  return enqueueTriggers(state, [{
    id: `then-${then.cardId}-${then.step ?? ''}`,
    controller: then.owner, point: 'whenPlayed', cardId: then.cardId, abilityIndex: -1, layer: 0,
    ...(then.sourceInstanceId ? { sourceInstanceId: then.sourceInstanceId } : {}),
    resume: then,
  }])
}

/**
 * How many cards a search by `owner` looks at: the base count times every `searchModifier` **anything
 * they control** contributes (Arcana Star Map x2).
 *
 * **Scoped to the player, not to the searching unit.** Arcana Star Map reads "Attached unit gains: 'If
 * *you* would search a number of cards from your deck, search twice that number of cards instead'",
 * and "you" is the controller: units do not search, players do. The upgrade grants its host an ability
 * whose effect is about the player, so every search that player makes is doubled while the host is in
 * play, whichever card does the searching.
 *
 * This was previously keyed on the searching unit's own upgrades, which made the card do nothing
 * except in the one case where the Star Map happened to sit on the very unit that searched.
 *
 * Modifiers multiply, so two would be x4. Arcana Star Map is Unique, but that is a property of the
 * card rather than of this rule.
 */
export function searchCount(state: GameState, owner: PlayerId, baseCount: number): number {
  let n = baseCount
  for (const unit of state.players[owner].units) {
    for (const cardId of abilityCardIds(state, unit)) {
      n *= getCardDefinition(cardId)?.searchModifier?.(state, unit) ?? 1
    }
  }
  return n
}

/**
 * Effect primitives: pure `(state, …) => state` building blocks that card
 * abilities compose. Card-type-agnostic and reused across units/leaders/events/
 * upgrades. Unit-targeting primitives take an instance id and find it on either
 * side, so an ability doesn't need to know who controls the unit. Grown as needed.
 */

/** Find a unit by instance id on either side. */
export function findUnit(state: GameState, instanceId: string): { owner: PlayerId; unit: UnitState } | undefined {
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const unit = state.players[owner].units.find(u => u.instanceId === instanceId)
    if (unit) return { owner, unit }
  }
  return undefined
}

/**
 * Whether ANY card in play currently protects `target` from an enemy ability's `action` — capture,
 * damage, defeat, exhaust, return-to-hand or take-control (Lurking TIE Phantom, Shadowed Intentions,
 * Rey, Mythosaur, Cassian Andor). The one function every guarded site asks. Two shapes contribute:
 * the target's own card or an attached upgrade declaring it (`cannotBeTargetedByEnemyAbility`, read
 * off `abilityCardIds` exactly as `unitKeywords`/`unitTraits` read their own per-card hooks), or
 * another card in play granting it as an aura (`grantsEnemyAbilityProtection`, scanned the same way
 * `auraContributions` scans `aura`).
 *
 * Never true when `attacker` is the target's own controller or is unknown: every printed instance of
 * this text is "by ENEMY card abilities", so a unit's own side is always free to act on it, and an
 * effect with no traceable source (no explicit `DamageSource`, no `state.resolvingSource`) reads the
 * same way unattributed damage already does elsewhere in this file — treated as the unit's own side
 * would be, not as an enemy ability.
 */
export function protectedFromEnemyAbility(
  state: GameState,
  target: UnitState,
  targetController: PlayerId,
  attacker: PlayerId | undefined,
  action: ProtectedAction,
): boolean {
  if (!attacker || attacker === targetController) return false
  for (const id of abilityCardIds(state, target)) {
    if (getCardDefinition(id)?.cannotBeTargetedByEnemyAbility?.(state, target, action)) return true
  }
  for (const side of ['player', 'opponent'] as PlayerId[]) {
    for (const source of state.players[side].units) {
      for (const id of abilityCardIds(state, source)) {
        if (getCardDefinition(id)?.grantsEnemyAbilityProtection?.(state, source, target, side === targetController, action)) return true
      }
    }
  }
  return false
}

/**
 * The one printed case of the protection landing on an attached upgrade rather than on a unit
 * (Willrow Hood). Asked at the position-addressed defeat/return sites, which is where an ability
 * naming a chosen upgrade reaches it — `defeatUpgrade`'s by-card-id form is always a card acting on
 * its own upgrade (a cost, a self-sacrifice), never an enemy ability reaching in, so it asks nothing.
 */
function upgradeProtectedFromEnemyAbility(
  state: GameState, hostId: string, index: number, attacker: PlayerId | undefined, action: 'defeat' | 'return',
): boolean {
  const found = findUnit(state, hostId)
  const upgrade = found?.unit.upgrades[index]
  if (!found || !upgrade || !attacker || attacker === found.owner) return false
  return abilityCardIds(state, found.unit).some(id => getCardDefinition(id)?.protectsAttachedUpgrade?.(state, found.unit, upgrade, action))
}

/**
 * Move a unit from `from` to `to`, unchanged in every other respect. `owner` records where the card
 * came from so it can go home: to that player's discard if it's defeated, or back under their
 * control when the change ends. Moving a unit that was already stolen keeps the ORIGINAL owner, and a
 * unit returning to its owner drops both fields entirely.
 *
 * `until` is how long the change lasts (see `UnitState.controlUntil`); omitted, it ends as the regroup
 * phase starts.
 */
export function takeControlOfUnit(state: GameState, from: PlayerId, to: PlayerId, instanceId: string, until?: UnitState['controlUntil']): GameState {
  const unit = state.players[from].units.find(u => u.instanceId === instanceId)
  if (!unit || from === to) return state
  // Only two players exist, so `to` gaining control is always "an opponent" of `from` losing it
  // (Rey: "opponents can't take control of this unit") — no source-tracing needed, unlike the other
  // actions below, which a unit's own side can just as easily aim at an enemy.
  if (protectedFromEnemyAbility(state, unit, from, to, 'takeControl')) return state
  note(state, { kind: 'control', unit: unitRef(unit, from), to })
  const cardOwner = unit.owner ?? from
  const moved: UnitState = cardOwner === to
    ? { ...unit, owner: undefined, controlUntil: undefined }
    : { ...unit, owner: cardOwner, controlUntil: until }
  const without = updatePlayer(state, from, { units: state.players[from].units.filter(u => u.instanceId !== instanceId) })
  return updatePlayer(without, to, { units: [...without.players[to].units, moved] })
}

/**
 * Hand back every unit whose change of control has ended. `atRegroup` also ends the plain "until the
 * regroup phase" ones; otherwise only those tied to a unit that has since left play (Grand Moff
 * Tarkin) go home. A permanent change never does.
 */
export function returnControlledUnits(state: GameState, atRegroup: boolean): GameState {
  const inPlay = new Set([...state.players.player.units, ...state.players.opponent.units].map(u => u.instanceId))
  const ended = (u: UnitState): boolean => {
    const until = u.controlUntil
    if (until === undefined) return atRegroup
    if (typeof until === 'object') return !u.upgrades.some(up => up.cardId === until.whileAttached)
    return until !== 'permanent' && !inPlay.has(until)
  }
  let next = state
  for (const controller of ['player', 'opponent'] as PlayerId[]) {
    for (const u of next.players[controller].units.filter(x => x.owner !== undefined && x.owner !== controller && ended(x))) {
      next = takeControlOfUnit(next, controller, u.owner!, u.instanceId)
    }
  }
  return next
}

/**
 * Move the resource at `index` of `from`'s zone to `to`'s, keeping its ready or exhausted state (CR
 * 27.1.c). `owner` is kept as `takeControlOfUnit` keeps it, and `until` names the unit whose leaving
 * play hands it back (DJ). A resource going home to its owner drops both.
 */
export function takeControlOfResource(state: GameState, from: PlayerId, to: PlayerId, index: number, until?: string): GameState {
  const resource = state.players[from].resources[index]
  if (!resource || from === to) return state
  const cardOwner = resource.owner ?? from
  const moved: ResourceState = { cardId: resource.cardId, exhausted: resource.exhausted, ...(cardOwner !== to ? { owner: cardOwner } : {}), ...(cardOwner !== to && until ? { controlUntil: until } : {}) }
  const without = updatePlayer(state, from, { resources: state.players[from].resources.filter((_, i) => i !== index) })
  return updatePlayer(without, to, { resources: [...without.players[to].resources, moved] })
}

/**
 * Hand back every resource whose taker has left play (DJ), the resource counterpart of
 * `returnControlledUnits`, swept at the same moment.
 */
export function returnControlledResources(state: GameState): GameState {
  const inPlay = new Set([...state.players.player.units, ...state.players.opponent.units].map(u => u.instanceId))
  let next = state
  for (const controller of ['player', 'opponent'] as PlayerId[]) {
    for (;;) {
      const zone = next.players[controller].resources
      const i = zone.findIndex(r => r.controlUntil !== undefined && !inPlay.has(r.controlUntil))
      if (i === -1) break
      const owner = zone[i].owner
      next = owner !== undefined && owner !== controller
        ? takeControlOfResource(next, controller, owner, i)
        : updatePlayer(next, controller, { resources: zone.map((r, n) => (n === i ? { cardId: r.cardId, exhausted: r.exhausted } : r)) })
    }
  }
  return next
}

function patchUnit(state: GameState, owner: PlayerId, instanceId: string, patch: (u: UnitState) => UnitState): GameState {
  const p = state.players[owner]
  return {
    ...state,
    players: { ...state.players, [owner]: { ...p, units: p.units.map(u => (u.instanceId === instanceId ? patch(u) : u)) } },
  }
}

/**
 * Attach `count` token upgrades (Shield/Experience/Advantage) to a unit, owned by its controller.
 *
 * **All of them attach, then the trigger fires once** (#498). Sabine Wren reads "When 1 or more
 * upgrades attach to this unit", so a three-token grant is one event, not three. Granting them
 * one-at-a-time raised three separate choices on prod and let the opponent exhaust two units off a
 * single Zeb play.
 *
 * The boundary is one **call**, which is one trigger's worth of attaching. Two separate effects each
 * granting in the same action are two events and fire twice, which is the reading two judges
 * confirmed: Unfettered Ambition attaching, then its own effect granting Advantage, is two.
 *
 * A count of zero is not an attach event, so it neither attaches nor fires.
 *
 * `givenBy` is the player who **gave** the tokens, recorded for "if you gave a token upgrade to a unit
 * this phase" (Jar Jar Binks). It defaults to the unit's controller, which is who gave them for every
 * grant a card makes to its own side; the callers that can land a token on an enemy unit (the choice
 * that raised it knows who answered it, and Weakness tokens) pass the giver.
 */
export function giveTokens(state: GameState, instanceId: string, tokenId: string, count: number, givenBy?: PlayerId): GameState {
  const found = findUnit(state, instanceId)
  if (!found || count <= 0) return state
  const tokens = Array.from({ length: count }, () => ({ cardId: tokenId, owner: found.owner }))
  const recorded = recordTokenUpgradeGiven(recordTokenCreated(state, found.owner), givenBy ?? found.owner)
  return fireUpgradeAttached(attachUpgrades(recorded, instanceId, tokens), instanceId)
}

/**
 * Put `upgrades` on a unit: **the engine's one write that attaches an upgrade.** Every way an upgrade
 * reaches a unit comes through here, so they cannot disagree about what attaching is:
 *
 * - **played** (`played` true, only from `playUpgradeCardOnto`): also counts toward the unit's
 *   `upgradesPlayedThisRound`;
 * - **created** (a token given by an effect, the Shield from Shielded, CR 3.7.2 and 3.7.2b) and **moved** from
 *   another unit (CR 3.6.14: detached and attached simultaneously): attached, never played.
 *
 * It fires nothing, because an attach belongs to whatever batch the event that caused it is building (a
 * play's own When Played, a unit entering). The caller fires the host's attach reactions with
 * {@link collectUpgradeAttached} or {@link fireUpgradeAttached}, passing `upgradePlayed` only for a play.
 * (A leader deploying with Shielded fires none: no leader has an attach reaction.)
 */
export function attachUpgrades(state: GameState, instanceId: string, upgrades: UnitState['upgrades'], played = false): GameState {
  const found = findUnit(state, instanceId)
  if (!found || upgrades.length === 0) return state
  note(state, { kind: 'gain', on: unitRef(found.unit, found.owner), cardIds: upgrades.map(u => u.cardId) })
  return patchUnit(state, found.owner, instanceId, u => ({
    ...u,
    upgrades: [...u.upgrades, ...upgrades],
    // Per unit and per round ("the first upgrade you play on this unit each round", Guardian of the Whills).
    ...(played ? { upgradesPlayedThisRound: (u.upgradesPlayedThisRound ?? 0) + 1 } : {}),
  }))
}

/**
 * Put an upgrade that has just come off its host where it goes, `zone` being where the effect sends a
 * card (its owner's discard pile on a defeat, hand on a bounce). A token ceases to exist, and a leader
 * deployed as a Pilot upgrade goes back to its owner's base zone exhausted, as a defeated leader unit
 * does: a leader card is never in a hand or a discard pile. Every site that takes an upgrade out of
 * play comes through here, so the leader rule is stated once.
 */
export function sendAttachmentFromPlay(state: GameState, up: UpgradeAttachment, zone: 'discard' | 'hand'): GameState {
  const type = state.cards[up.cardId]?.type
  if (type === 'token') return state
  if (zone === 'discard' && escapesDefeat(up)) return putAttachmentInGround(state, up)
  const p = state.players[up.owner]
  if (type === 'leader') return updatePlayer(state, up.owner, { leader: { ...p.leader, deployed: false, exhausted: true } })
  return updatePlayer(state, up.owner, zone === 'hand' ? { hand: [...p.hand, up.cardId] } : { discard: [...p.discard, up.cardId] })
}

/**
 * Whether a defeat of `up` is replaced by it moving to the ground arena as a unit (Luke Skywalker's
 * upgrade side, `defeatedMovesToGround`). Such an upgrade is not defeated, so the sites that fire
 * "when a friendly upgrade is defeated" leave its owner out.
 */
export function escapesDefeat(up: UpgradeAttachment): boolean {
  return up.unitCard === true && getCardDefinition(upgradeSideId(up.cardId))?.defeatedMovesToGround === true
}

/**
 * Put a unit card attached as an upgrade, already off its host, into the ground arena as an exhausted
 * unit under its owner (Eject, Luke Skywalker). A leader card becomes that player's leader unit, still
 * deployed. It was in play all along, so nothing reads it as entering play or as played.
 */
function putAttachmentInGround(state: GameState, up: UpgradeAttachment): GameState {
  const moved: UnitState = {
    instanceId: `u${state.instanceCounter}`,
    cardId: up.cardId,
    arena: 'ground',
    damage: 0,
    exhausted: true,
    isLeader: state.cards[up.cardId]?.type === 'leader',
    upgrades: [],
  }
  note(state, { kind: 'enter', unit: unitRef(moved, up.owner), moved: true })
  const next = { ...state, instanceCounter: state.instanceCounter + 1 }
  return updatePlayer(next, up.owner, { units: [...next.players[up.owner].units, moved] })
}

/**
 * "Detach a Pilot upgrade, move it to the ground arena as a unit, and exhaust it" (Eject): the unit
 * card attached at `index` on `hostId` leaves it for the ground arena. Detaching is not a defeat, so
 * nothing on the old host fires. A no-op unless that attachment is a unit card.
 */
export function moveAttachmentToGround(state: GameState, hostId: string, index: number): GameState {
  const found = findUnit(state, hostId)
  const up = found?.unit.upgrades[index]
  if (!found || !up?.unitCard) return state
  note(state, { kind: 'lose', on: unitRef(found.unit, found.owner), cardIds: [up.cardId] })
  const detached = patchUnit(state, found.owner, hostId, u => ({ ...u, upgrades: u.upgrades.filter((_, i) => i !== index) }))
  return putAttachmentInGround(detached, up)
}

/**
 * Attach `cardId`, a unit card that is off the board, to `hostId` as an upgrade under `owner`
 * (`unitCard`), and fire the host's attach reactions. It attaches, it is not played. With the host
 * gone the card is defeated instead.
 */
export function attachCardAsUnitUpgrade(state: GameState, cardId: string, owner: PlayerId, hostId: string): GameState {
  if (!findUnit(state, hostId)) return sendAttachmentFromPlay(state, { cardId, owner, unitCard: true }, 'discard')
  return fireUpgradeAttached(attachUpgrades(state, hostId, [{ cardId, owner, unitCard: true }]), hostId, false, cardId)
}

/**
 * "Attach this unit as an upgrade to ..." (Poe Dameron, Sidon Ithano, Phantom II, Corvus): the unit
 * stops being a unit and attaches to `hostId` under its controller. "Defeat all upgrades on it and
 * remove all damage from it": its upgrades are defeated, its damage goes with the unit, and anything it
 * had captured is released. It does not leave play, so nothing reads it as defeated or leaving.
 */
export function attachUnitAsUpgrade(state: GameState, unitId: string, hostId: string): GameState {
  const found = findUnit(state, unitId)
  if (!found || unitId === hostId || !findUnit(state, hostId)) return state
  const { owner: controller, unit } = found
  note(state, { kind: 'leave', unit: unitRef(unit, controller), how: 'attached' })
  let next = updatePlayer(state, controller, { units: state.players[controller].units.filter(u => u.instanceId !== unitId) })
  for (const up of unit.upgrades) next = sendAttachmentFromPlay(next, up, 'discard')
  const lost = unit.upgrades.filter(up => state.cards[up.cardId]?.type !== 'token' && !escapesDefeat(up))
  if (lost.length > 0) next = fireUpgradesDefeated(next, lost.map(up => up.owner), lost)
  next = releaseCaptured(next, unit.captured ?? [])
  return attachCardAsUnitUpgrade(next, unit.cardId, controller, hostId)
}

/** Defeat one upgrade already off its host: where it goes, then "when a friendly upgrade is defeated" unless it escaped. */
function defeatAttachment(state: GameState, up: UpgradeAttachment): GameState {
  const next = sendAttachmentFromPlay(state, up, 'discard')
  return escapesDefeat(up) ? next : fireUpgradesDefeated(next, [up.owner], state.cards[up.cardId]?.type === 'token' ? [] : [up])
}

/** Attach a single token upgrade. See {@link giveTokens} for why the count-many form exists. */
export function giveToken(state: GameState, instanceId: string, tokenId: string, givenBy?: PlayerId): GameState {
  return giveTokens(state, instanceId, tokenId, 1, givenBy)
}

/**
 * Attach tokens of **different kinds** to one unit in a single attach event, for the cards that print
 * "give an Experience token and a Shield token to it". {@link giveTokens} is one kind at a time, and
 * calling it twice would be two events, firing Sabine Wren twice for what the card states as one grant.
 */
export function giveMixedTokens(state: GameState, instanceId: string, tokenIds: readonly string[], givenBy?: PlayerId): GameState {
  const found = findUnit(state, instanceId)
  if (!found || tokenIds.length === 0) return state
  const recorded = recordTokenUpgradeGiven(tokenIds.reduce(acc => recordTokenCreated(acc, found.owner), state), givenBy ?? found.owner)
  const tokens = tokenIds.map(cardId => ({ cardId, owner: found.owner }))
  return fireUpgradeAttached(attachUpgrades(recorded, instanceId, tokens), instanceId)
}

// ── Credit tokens (LAW's set mechanic, #602) ──────────────────────────────────────────────────────
// Unlike Experience/Shield/Weakness, a Credit token is not attached to a unit as an upgrade: it has
// no board identity, belongs to a PLAYER, and is fungible, so `PlayerState.creditTokens` is a plain
// count. Its printed rule ("While paying resources, you may defeat this token. If you do, pay 1
// less.") is a standing rule about paying, asked in the paying step in front of every cost
// (`payment.ts`), not something a card declares.

/** How many Credit tokens `owner` currently holds. */
export function friendlyCreditTokens(state: GameState, owner: PlayerId): number {
  return state.players[owner].creditTokens ?? 0
}

/** `owner` creates `count` Credit tokens. Records `tokensCreated` the same as `giveTokens` and
 *  `createTokenUnits` (The Client, #602's own routing comment on #458). */
export function createCreditTokens(state: GameState, owner: PlayerId, count = 1): GameState {
  if (count <= 0) return state
  return recordTokenCreated(updatePlayer(state, owner, { creditTokens: friendlyCreditTokens(state, owner) + count }), owner)
}

/** Defeat up to `count` of `owner`'s Credit tokens, clamped to what they hold. A defeated Credit
 *  triggers nothing (it carries no such ability), the same as a defeated resource. */
export function defeatCreditTokens(state: GameState, owner: PlayerId, count = 1): GameState {
  const held = friendlyCreditTokens(state, owner)
  if (count <= 0 || held === 0) return state
  return updatePlayer(state, owner, { creditTokens: Math.max(0, held - count) })
}

/** "Take control of an enemy Credit token": the count moves from `from` to `to`, clamped to what
 *  `from` holds. A no-op when `from` holds none. */
export function takeControlOfCreditTokens(state: GameState, from: PlayerId, to: PlayerId, count = 1): GameState {
  const moved = Math.min(count, friendlyCreditTokens(state, from))
  return moved > 0 ? createCreditTokens(defeatCreditTokens(state, from, moved), to, moved) : state
}

// ── The Force (LOF's set mechanic, #462) ──────────────────────────────────────────────────────
// CR 8.37: a Force token is capped at one per player (unlike Credit, a plain boolean rather than a
// count). "The Force is with you" creates it (a no-op while already held); "Use the Force" is always
// an OPTIONAL defeat of it, per CR 8.37.4, even on a card whose printed text omits the word "may" —
// `mayPayThen.useForce` (legalMoves.ts/resolve.ts) is where that optionality is enforced, mirroring
// how every Bounty collection is optional regardless of its own printed wording (#467).

/** Whether `owner` currently controls their Force token. */
export function hasForceToken(state: GameState, owner: PlayerId): boolean {
  return state.players[owner].forceToken ?? false
}

/** "The Force is with you": `owner` creates their Force token. A no-op while they already hold one
 *  (CR 8.37.1), so this never needs its own affordability check. */
export function createForceToken(state: GameState, owner: PlayerId): GameState {
  return hasForceToken(state, owner) ? state : recordTokenCreated(updatePlayer(state, owner, { forceToken: true }), owner)
}

/** "Use the Force": defeat `owner`'s Force token. A no-op if they don't hold one — callers gate the
 *  choice on `hasForceToken` first, the same as any other cost that can't be offered unaffordable. */
export function defeatForceToken(state: GameState, owner: PlayerId): GameState {
  return hasForceToken(state, owner) ? updatePlayer(state, owner, { forceToken: false }) : state
}

/**
 * `owner` uses the Force: the token is defeated, `then` runs the rest of the ability that used it, and
 * "When you use the Force" (`whenUseForce`) fires for `owner`'s leader, base and units. Every use goes
 * through here, whether as a "[use the Force]" action cost or a "use the Force. If you do" choice.
 *
 * The trigger fires after `then`, so it resolves once the ability that used the Force has: a choice that
 * ability raised is answered first, since the queue drains nothing while a choice is open (CR 7.6).
 * Defeating the token by any other route ("defeat your Force token") is not a use and fires nothing.
 */
export function forceUse(state: GameState, owner: PlayerId, then: (s: GameState) => GameState = s => s): GameState {
  if (!hasForceToken(state, owner)) return state
  const used = then(defeatForceToken(state, owner))
  return fireBatch(used, [...collectPlayerTriggers(used, 'whenUseForce', owner), ...collectUnitsTrigger(used, 'whenUseForce', owner)])
}

/**
 * Move a unit to the other arena (Blue Leader: "move this unit to the ground arena"). The unit keeps
 * its damage, upgrades and ready state: only where it fights changes, and every arena test in the
 * engine reads `arena`, so nothing else has to be told.
 */
export function moveUnitToArena(state: GameState, instanceId: string, arena: UnitState['arena']): GameState {
  const found = findUnit(state, instanceId)
  if (!found || found.unit.arena === arena) return state
  return patchUnit(state, found.owner, instanceId, u => ({ ...u, arena }))
}

/**
 * Fire "when 1 or more upgrades attach to this unit" (Sabine Wren) on the receiving unit.
 * Follows every {@link attachUpgrades}: token grants (here), a play, a Shielded entry, and a move.
 * Batching is {@link giveTokens}' job: this fires once per call, so callers granting several tokens
 * must attach them together rather than in a loop.
 */
export function fireUpgradeAttached(state: GameState, instanceId: string, upgradePlayed = false, attachedCardId?: string): GameState {
  return fireBatch(state, collectUpgradeAttached(state, instanceId, upgradePlayed, undefined, attachedCardId))
}

/**
 * Open the Support pending choice: another ready unit may attack, gaining the Support source's
 * abilities for that attack (see the `support` case in the attack dispatcher). No choice if there is
 * no other ready unit. Shared by playing a Support unit and deploying a Support leader.
 */
export function openSupportChoice(state: GameState, owner: PlayerId, sourceInstanceId: string): GameState {
  const others = state.players[owner].units.filter(u => u.instanceId !== sourceInstanceId && !u.exhausted)
  if (others.length === 0) return state
  // Record the source card as well as the instance: the Support unit can leave play before the
  // choice is answered, and an instance id that no longer resolves cannot name anything (#374).
  const sourceCardId = state.players[owner].units.find(u => u.instanceId === sourceInstanceId)?.cardId
  return pushChoice(state, {
    kind: 'support',
    id: sourceInstanceId,
    controller: owner,
    unitId: sourceInstanceId,
    ...(sourceCardId ? { source: { cardId: sourceCardId, controller: owner } } : {}),
  })
}

/** {@link fireUpgradeAttached} as data, for a caller folding it into a wider batch (a unit entering). */
export function collectUpgradeAttached(state: GameState, instanceId: string, upgradePlayed = false, playingPlayer?: PlayerId, attachedCardId?: string): PendingTrigger[] {
  const found = findUnit(state, instanceId)
  // Who played it, since an opponent can play an upgrade on your unit ("when YOU play an upgrade on this unit").
  return found ? collectUnitTriggers(state, 'whenUpgradeAttached', found.unit, found.owner, { upgradePlayed, ...(playingPlayer ? { playingPlayer } : {}), ...(attachedCardId ? { attachedCardId } : {}) }) : []
}

/**
 * Queue a "your next unit …" grant for `owner` this phase. The grant (keywords, a cost
 * delta, and/or enters-ready, with an optional trait/power filter) is consumed by the next unit that
 * matches its filter — cost in `effectiveCost`, the rest in `playUnitCard`; cleared at regroup. Generic:
 * Sabine (Shielded), Mouse Droid (−1 to the next Imperial), Neel (next ≤1-power unit enters ready).
 */
export function grantNextUnit(state: GameState, owner: PlayerId, grant: NextUnitGrant): GameState {
  return updatePlayer(state, owner, { nextUnitGrants: [...(state.players[owner].nextUnitGrants ?? []), grant] })
}

/**
 * What the cards in play add to one instance of ability damage (Ty Yorrick: "that much damage plus 1").
 * `from` is the dealing ability, and `targetController` controls the unit or base it damages. A "you
 * may" the engine answers itself: taken whenever the damage is aimed at an opponent's unit or base, and
 * declined when it is aimed at the ability's own side, where more damage is only ever a cost.
 */
export function abilityDamageBonus(state: GameState, from: DamageSource | undefined, targetController: PlayerId): number {
  if (!from || from.controller === targetController) return 0
  let bonus = 0
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    for (const self of state.players[owner].units) {
      for (const cardId of abilityCardIds(state, self)) {
        bonus += getCardDefinition(cardId)?.abilityDamageBonus?.(state, self, owner, from, targetController) ?? 0
      }
    }
  }
  return bonus
}

/**
 * Deal `amount` damage to a player's base. The caller runs the win check.
 *
 * `combat` names the attacking unit when this is combat damage, which is what lets the base owner's
 * side tell an attack from an ability's ping (Populist Advisor gains Sentinel only against an enemy
 * unit's combat damage). It is absent for every ability that damages a base.
 */
export function dealDamageToBase(state: GameState, player: PlayerId, rawAmount: number, source?: DamageSource, combat?: { attackerInstanceId: string }, boost = true): GameState {
  // "That much damage plus 1" (Ty Yorrick) replaces an ability's damage before anything prevents it.
  // `boost` is false for a follow-up point of an already-boosted instance (indirect damage assigned
  // one point at a time), so the bonus isn't added again for every point the pool is split across.
  const amount = rawAmount > 0 && !combat && boost ? rawAmount + abilityDamageBonus(state, source ?? state.resolvingSource, player) : rawAmount
  // The base's own prevention (Alliance Shield Generator), which settles the damage entirely when it acts.
  if (amount > 0 && !damageIsUnpreventable(state, source)) {
    for (const cardId of baseAbilityCardIds(state.players[player].base)) {
      const intercepted = getCardDefinition(cardId)?.baseAbilities?.interceptDamage?.(state, player, amount)
      if (intercepted) return intercepted
    }
  }
  const p = state.players[player]
  const dealt = baseDamageAfterPrevention(state, player, amount, source)
  // A shielded base used its prevention up on this damage.
  if (amount > 0 && dealt === 0 && state.shieldedBases?.includes(player) && !damageIsUnpreventable(state, source)) {
    const left = state.shieldedBases.filter(b => b !== player)
    return { ...state, shieldedBases: left.length > 0 ? left : undefined }
  }
  if (dealt <= 0) return state
  let next: GameState = { ...state, players: { ...state.players, [player]: { ...p, base: { ...p.base, damage: p.base.damage + dealt } } } }
  note(state, { kind: 'damage', on: player, amount: dealt }, source)
  next = recordBaseDamaged(next, player, dealt) // "an enemy base was damaged this phase" (Baylan Skoll)
  const dealer = damageDealer(state, source, combat !== undefined)
  // Which unit damaged an opponent's base: the attacker, or the unit whose ability this is (Moff Gideon
  // reads combat only, Cassian Andor either). Only damage that actually LANDED counts, which is why this
  // sits below the prevention above rather than beside `recordBaseAttacked` at the declaration.
  const damager = combat?.attackerInstanceId ?? (dealer?.controller !== player ? dealer?.unitId : undefined)
  if (damager) next = recordBaseDamagedBy(next, damager, combat !== undefined)
  // One damage event, heard by both sides: "when your base is dealt damage" (Blade Three) and "when
  // you deal damage to an enemy base" (Cassian Andor) are its two readings.
  const indirect = (source ?? state.resolvingSource)?.indirect === true
  return fireBatch(next, collectDamageDealt(next, { owner: player, units: [], base: dealt, byCombat: combat !== undefined, ...(dealer ? { dealer } : {}), ...(indirect ? { indirect } : {}) }))
}

/**
 * Who dealt damage from `source`: the card and controller, and the unit when a unit in play dealt it.
 * With no source named, the effect resolving at the time dealt it (`GameState.resolvingSource`); with
 * neither, nobody is named, and a card that reads "you deal" does not hear it.
 *
 * Combat damage is always a unit's, including a defender that the same damage step defeats, so its
 * instance is taken as given rather than looked up.
 */
export function damageDealer(state: GameState, source: DamageSource | undefined, byCombat: boolean): DamageDealt['dealer'] {
  const from = source ?? state.resolvingSource
  if (!from) return undefined
  // A choice's stamped source names the card; the resolving effect may also know its instance.
  const instanceId = from.instanceId ?? (state.resolvingSource?.cardId === from.cardId ? state.resolvingSource.instanceId : undefined)
  const isUnit = instanceId !== undefined && (byCombat || findUnit(state, instanceId) !== undefined)
  return { controller: from.controller, cardId: from.cardId, ...(isUnit ? { unitId: instanceId } : {}) }
}

/** Everything one damage event triggers: both players' undeployed leaders, bases and units, the damaged side first. */
export function collectDamageDealt(state: GameState, event: DamageDealt): PendingTrigger[] {
  const ctx = { damageDealt: event }
  return [event.owner, opponentOf(event.owner)].flatMap(p => [
    ...collectPlayerTriggers(state, 'whenDamageDealt', p, ctx),
    ...collectUnitsTrigger(state, 'whenDamageDealt', p, ctx),
  ])
}

/**
 * Settle a set of upgrades being defeated: mark the phase for Baylan Skoll and fire "when a friendly
 * upgrade is defeated" (Zeb Orrelios).
 *
 * `upgradeOwners` carries ONE ENTRY PER UPGRADE, not one per player, and the trigger fires once for
 * each. Zeb reads "When a friendly upgrade is defeated: Deal 1 damage to a base" with no
 * once-each-round clause, and this set states that limit whenever it applies, so a unit dying with
 * three upgrades really is three reactions. Duplicate ids are de-collided by `pushChoice`, so each
 * firing leaves its own answerable choice.
 *
 * An upgrade belongs to whoever PLAYED it, not to the host's controller (#378), so a mixed stack
 * reaches each side's watchers separately.
 */
export function fireUpgradesDefeated(state: GameState, upgradeOwners: PlayerId[], defeated: readonly UpgradeAttachment[] = []): GameState {
  let next = state
  // One batch, not one per upgrade: they are defeated by the same event, so their reactions are
  // simultaneous and belong in one ordering question rather than nested under each other.
  const owed: PendingTrigger[] = []
  for (const owner of upgradeOwners) {
    next = recordUpgradeDefeated(next, owner)
    owed.push(...collectUnitsTrigger(next, 'whenFriendlyUpgradeDefeated', owner))
  }
  // Each defeated card upgrade's own "When Defeated" (Roger Roger), heard from its owner's discard pile.
  for (const up of defeated) {
    if (!up.unitCard) owed.push(...collectCardTriggers('whenThisUpgradeDefeated', up.cardId, up.owner, `${up.cardId}-defeated`))
  }
  return fireBatch(next, owed)
}

/**
 * How much of `amount` actually lands on `player`'s base after their own units' prevention effects
 * (At Attin Safety Droid caps an instance at 4). Exposed separately so callers that report the
 * damage dealt (When Attack Ends → Hera Syndulla) quote the post-prevention figure.
 */
export function baseDamageAfterPrevention(state: GameState, player: PlayerId, amount: number, source?: DamageSource): number {
  if (damageIsUnpreventable(state, source)) return amount
  // Close the Shield Gate: the next damage to this base this phase is prevented whole.
  if (amount > 0 && state.shieldedBases?.includes(player)) return 0
  let out = amount
  for (const u of state.players[player].units) {
    for (const cid of abilityCardIds(state, u)) {
      const hook = getCardDefinition(cid)?.preventBaseDamage
      if (hook) out = hook(state, u, out)
    }
  }
  return Math.max(0, out)
}

/**
 * True if this instance of damage ignores Shields and base-damage prevention (Gorian Shard's
 * Corsair, or indirect damage's own printed "unpreventable damage", set directly on the source
 * rather than read from a card hook). Asked of every unit in play belonging to the damage's controller.
 */
export function damageIsUnpreventable(state: GameState, source?: DamageSource): boolean {
  if (!source) return false
  if (source.unpreventable) return true
  return state.players[source.controller].units.some(u =>
    abilityCardIds(state, u).some(id => getCardDefinition(id)?.makesDamageUnpreventable?.(state, u, source) ?? false),
  )
}

/**
 * What indirect damage `source` deals gains before the receiving player assigns it ("indirect damage
 * you deal to opponents is increased by 1", Hunting Aggressor). Asked only of units the DEALER
 * controls — the target's side never adds to damage headed for itself.
 */
export function indirectDamageBonus(state: GameState, source: DamageSource, targetController: PlayerId): number {
  if (source.controller === targetController) return 0
  let bonus = 0
  for (const self of state.players[source.controller].units) {
    for (const cardId of abilityCardIds(state, self)) {
      bonus += getCardDefinition(cardId)?.indirectDamageBonus?.(state, self, source, targetController) ?? 0
    }
  }
  return bonus
}

/**
 * True when a card in play makes `source`'s controller assign their own indirect damage instead of
 * the player it targets ("you assign all indirect damage you deal to opponents", Devastator). Asked
 * only of units the DEALER controls.
 */
export function indirectDamageAssignedByDealer(state: GameState, source: DamageSource, targetController: PlayerId): boolean {
  if (source.controller === targetController) return false
  return state.players[source.controller].units.some(self =>
    abilityCardIds(state, self).some(cardId => getCardDefinition(cardId)?.assignsIndirectDamage?.(state, self, source, targetController) ?? false),
  )
}

/** Heal `amount` damage from a unit — remove that much damage, never below 0. No-op if absent. */
export function healUnit(state: GameState, instanceId: string, amount: number): GameState {
  const found = findUnit(state, instanceId)
  if (!found || found.unit.damage === 0 || amount <= 0) return state
  // "Each friendly unit that was healed this phase" (Barriss Offee) — recorded here, which is the
  // one place a unit is healed, so every source of healing counts.
  const amountHealed = Math.min(amount, found.unit.damage)
  note(state, { kind: 'heal', on: unitRef(found.unit, found.owner), amount: amountHealed })
  const healed = recordUnitHealed(patchUnit(state, found.owner, instanceId, u => ({ ...u, damage: u.damage - amountHealed })), instanceId)
  // "When 1 or more damage is healed from this unit" (Silver Angel), with what the heal removed.
  const unit = findUnit(healed, instanceId)!.unit
  return fireBatch(healed, collectUnitTriggers(healed, 'whenHealed', unit, found.owner, { amountHealed }))
}

/**
 * Resource the top card of a player's deck: move deck[0] into resources. No-op if empty.
 *
 * **Exhausted, per CR 1.7.7**: "if an ability instructs a player to resource a card, the card is placed
 * facedown and exhausted in that player's resource zone unless otherwise specified". Only a card whose
 * text says otherwise arrives ready, and neither card reaching this path does (Long Live the Empire,
 * The Armorer), so the default is all this needs to implement.
 *
 * The distinction is tempo rather than economy: a ready resource is spendable in the same action that
 * created it, so ramp that arrives ready funds itself a round early.
 */
export function resourceTopOfDeck(state: GameState, owner: PlayerId): GameState {
  const p = state.players[owner]
  if (p.deck.length === 0) return state
  return afterResourcing({ ...state, players: { ...state.players, [owner]: { ...p, resources: [...p.resources, { cardId: p.deck[0], exhausted: true }], deck: p.deck.slice(1) } } }, owner)
}

/**
 * `controller` has just resourced a card: each of their units' "when you resource a card" (Maz
 * Kanata), applied at once. Every door a card enters its controller's resource zone through calls this.
 */
export function afterResourcing(state: GameState, controller: PlayerId): GameState {
  return state.players[controller].units.reduce((acc, u) => abilityCardIds(acc, u).reduce((s, cid) => {
    const self = s.players[controller].units.find(x => x.instanceId === u.instanceId)
    const hook = getCardDefinition(cid)?.whenYouResource
    return self && hook ? hook(s, self) : s
  }, acc), state)
}

/**
 * Put `cardId` into play as a resource of `controller`: exhausted (CR 1.7.7) unless the card says to
 * ready it. The card must already be out of the zone it came from. `owner` is recorded only where it
 * is not `controller`, as `UnitState.owner` is.
 */
export function addResource(state: GameState, controller: PlayerId, cardId: string, owner: PlayerId = controller, ready = false): GameState {
  const resource = { cardId, exhausted: !ready, ...(owner !== controller ? { owner } : {}) }
  return afterResourcing(updatePlayer(state, controller, { resources: [...state.players[controller].resources, resource] }), controller)
}

/**
 * Take the resources at `indices` out of `controller`'s zone and put each card in its owner's discard
 * pile or hand. CR 1.7.4: which of a player's resources are ready is theirs to rearrange, and only the
 * two counts are game state. So the cards leaving are whichever the ability chose, but the counts fall
 * as the controller would have them: exhausted resources go first, unless the ability names ready ones
 * (`ready`, Greater Sarlacc), when the ready count falls by one for each.
 */
function removeResources(state: GameState, controller: PlayerId, indices: number[], to: 'discard' | 'hand', ready: boolean): GameState {
  const p = state.players[controller]
  const leaving = new Set(indices.filter(i => i >= 0 && i < p.resources.length))
  if (leaving.size === 0) return state
  const readyBefore = p.resources.filter(r => !r.exhausted).length
  const kept = p.resources.filter((_, i) => !leaving.has(i))
  const readyAfter = ready ? Math.max(0, readyBefore - leaving.size) : Math.min(readyBefore, kept.length)
  // Keep each card's own state where the counts allow, changing as few as it takes.
  let surplus = kept.filter(r => !r.exhausted).length - readyAfter
  const resources = kept.map(r => {
    if (surplus > 0 && !r.exhausted) { surplus--; return { ...r, exhausted: true } }
    if (surplus < 0 && r.exhausted) { surplus++; return { ...r, exhausted: false } }
    return r
  })
  let next = updatePlayer(state, controller, { resources })
  // A card returned to a hand from a resource zone is never shown, so only a defeat is noted.
  for (const i of [...leaving].sort((a, b) => a - b)) {
    const { cardId, owner = controller } = p.resources[i]
    const o = next.players[owner]
    if (to === 'discard') note(state, { kind: 'discard', owner, cardIds: [cardId] })
    next = updatePlayer(next, owner, to === 'hand' ? { hand: [...o.hand, cardId] } : { discard: [...o.discard, cardId] })
  }
  return next
}

/** Defeat the resource at `index` of `controller`'s zone into its owner's discard pile (CR 1.x.f). See `removeResources`. */
export function defeatResource(state: GameState, controller: PlayerId, index: number, opts: { ready?: boolean } = {}): GameState {
  return removeResources(state, controller, [index], 'discard', opts.ready === true)
}

/** Defeat several of `controller`'s resources at once (Greater Sarlacc's ready ones). See `removeResources`. */
export function defeatResources(state: GameState, controller: PlayerId, indices: number[], opts: { ready?: boolean } = {}): GameState {
  return removeResources(state, controller, indices, 'discard', opts.ready === true)
}

/** Return the resource at `index` of `controller`'s zone to its owner's hand. See `removeResources`. */
export function returnResourceToHand(state: GameState, controller: PlayerId, index: number): GameState {
  return removeResources(state, controller, [index], 'hand', false)
}

/**
 * Heal `amount` damage from a player's base — never below 0.
 *
 * **The only place a base is healed**, Restore included, which is what lets one card shut all of it
 * off (Confederate Tri-Fighter: "bases can't be healed"). Restore used to subtract from the base
 * inline in `attack`, where no such card could have reached it.
 *
 * `by` is the player whose ability or Restore causes the heal, `player` unless an opponent's ability
 * heals this base.
 */
export function healBase(state: GameState, player: PlayerId, amount: number, by: PlayerId = player): GameState {
  const p = state.players[player]
  if (p.base.damage === 0 || amount <= 0 || baseHealingSuppressed(state)) return state
  // Recorded and raised here, the one place a base is healed, so every source of healing counts.
  const amountHealed = Math.min(amount, p.base.damage)
  note(state, { kind: 'heal', on: player, amount: amountHealed })
  const healed = recordBaseHealed({ ...state, players: { ...state.players, [player]: { ...p, base: { ...p.base, damage: p.base.damage - amountHealed } } } }, player)
  // "When you heal damage from your base" (Darth Sidious), once per heal, with what it removed. Only a
  // heal the base's owner causes counts: the user's reading of "you heal", pending a judge ruling.
  if (by !== player) return healed
  return fireBatch(healed, collectUnitsTrigger(healed, 'whenBaseHealed', player, { amountHealed }))
}

/**
 * True while a card in play stops bases being healed, or one did for this phase (Shifty Suspects).
 * Either side's base: the cards say "bases".
 */
function baseHealingSuppressed(state: GameState): boolean {
  if (state.basesUnhealable) return true
  for (const side of ['player', 'opponent'] as PlayerId[]) {
    for (const u of state.players[side].units) {
      for (const cardId of abilityCardIds(state, u)) {
        if (getCardDefinition(cardId)?.suppressesBaseHealing?.(state, u) ?? false) return true
      }
    }
  }
  return false
}

/** Exhaust a unit (no-op if already exhausted or absent, or protected against an enemy ability doing it). */
export function exhaustUnit(state: GameState, instanceId: string): GameState {
  const found = findUnit(state, instanceId)
  if (!found || found.unit.exhausted) return state
  if (protectedFromEnemyAbility(state, found.unit, found.owner, state.resolvingSource?.controller, 'exhaust')) return state
  return patchUnit(state, found.owner, instanceId, u => ({ ...u, exhausted: true }))
}

/**
 * A leader lives in one of two places and carries its ready state wherever it is: `leader.exhausted`
 * while it sits in the base zone, and the unit's own `exhausted` once it has deployed. `deployLeader`
 * never touches the base-zone flag again, and regroup readies the two independently, so a cost paid
 * against the flag charges a deployed leader nothing.
 *
 * These two are the only correct way to ask about, and to charge, an "exhaust a friendly leader" cost.
 */
export function deployedLeaderUnit(state: GameState, owner: PlayerId): UnitState | undefined {
  const p = state.players[owner]
  return p.leader.deployed ? p.units.find(u => u.isLeader) : undefined
}

/** Whether an "exhaust a friendly leader" cost can still be paid. */
export function leaderCanExhaust(state: GameState, owner: PlayerId): boolean {
  const onBoard = deployedLeaderUnit(state, owner)
  // A deployed leader answers for itself; the base-zone flag is stale once it has left.
  if (state.players[owner].leader.deployed) return onBoard !== undefined && !onBoard.exhausted
  return !state.players[owner].leader.exhausted
}

/** Pay that cost, wherever the leader currently is. No-op if it cannot be paid. */
export function exhaustLeader(state: GameState, owner: PlayerId): GameState {
  const onBoard = deployedLeaderUnit(state, owner)
  if (onBoard) return exhaustUnit(state, onBoard.instanceId)
  if (state.players[owner].leader.deployed) return state // deployed but defeated: nothing to exhaust
  const p = state.players[owner]
  return p.leader.exhausted ? state : updatePlayer(state, owner, { leader: { ...p.leader, exhausted: true } })
}

/**
 * Create a token unit for `owner` — a fresh in-play unit from a built-in
 * token card (e.g. the Mandalorian). A Shielded token enters play with a shield
 * token, per its keyword. Consumes one instance id.
 */
/**
 * Create `count` token units, then offer any "double the tokens" replacement (Moff Jerjerrod).
 *
 * The card reads "if you would create N tokens, you may defeat this unit to create 2N instead". Rather
 * than pause mid-effect for that choice (which would need a resumable pipeline), we lean on the
 * equivalence **2N ≡ N then N more**: create the N, then offer a yes/no to defeat the replacer and top
 * up by another N. Same end state, no interrupt. The batch `count` is why this API exists — creating
 * one at a time would only ever let it add +1.
 */
export function createTokenUnits(state: GameState, owner: PlayerId, tokenCardId: string, count: number): GameState {
  let next = state
  for (let i = 0; i < count; i++) next = createTokenUnit(next, owner, tokenCardId)
  if (count <= 0) return next
  const replacer = next.players[owner].units.find(u =>
    abilityCardIds(next, u).some(id => getCardDefinition(id)?.doublesTokenCreation?.(next, u) ?? false),
  )
  return replacer
    ? pushChoice(next, { kind: 'mayDoubleTokens', id: `${replacer.instanceId}-double`, controller: owner, unitId: replacer.instanceId, token: tokenCardId, count })
    : next
}

/** Whether a unit `owner` plays or creates enters play ready because of a unit they control (Ritual Dragon). */
export function friendlyUnitsEnterReady(state: GameState, owner: PlayerId): boolean {
  return state.players[owner].units.some(u => abilityCardIds(state, u).some(id => getCardDefinition(id)?.unitsEnterReady?.(state, u) ?? false))
}

export function createTokenUnit(state: GameState, owner: PlayerId, tokenCardId: string): GameState {
  const tokenCard = state.cards[tokenCardId]
  const shielded = (tokenCard?.keywords ?? []).some(k => k.name === 'Shielded')
  const p = state.players[owner]
  const entersReady = friendlyUnitsEnterReady(state, owner)
    || p.units.some(u => abilityCardIds(state, u).some(id => getCardDefinition(id)?.tokensEnterReady?.(state, u) ?? false))
  const token: UnitState = {
    instanceId: `u${state.instanceCounter}`,
    cardId: tokenCardId,
    arena: tokenCard?.arena ?? 'ground',
    damage: 0,
    exhausted: !entersReady, // created units enter exhausted (CR 1.5.4b) unless an ability says otherwise
    isLeader: false,
    upgrades: shielded ? [{ cardId: TOKEN_SHIELD, owner }] : [],
  }
  note(state, { kind: 'enter', unit: unitRef(token, owner) })
  if (shielded) note(state, { kind: 'gain', on: unitRef(token, owner), cardIds: [TOKEN_SHIELD] })
  // A created token enters play, so it counts for "units that entered play this phase" (Padmé Amidala).
  // A Shielded token arrives with a Shield token, which is a token upgrade given to a unit; the token
  // UNIT itself is not one, which is the distinction `tokenUpgradesGiven` draws against `tokensCreated`.
  const given = (s: GameState) => (shielded ? recordTokenUpgradeGiven(s, owner) : s)
  const next = given(recordUnitEntered(recordTokenCreated({
    ...state,
    instanceCounter: state.instanceCounter + 1,
    players: { ...state.players, [owner]: { ...p, units: [...p.units, token] } },
  }, owner), owner, token.instanceId))
  // Every token unit is created here, so this is the one place "when you create a unit" fires. Each
  // token is its own arrival: "create 2" gives Greef Karga two Advantage tokens to hand out.
  return fireBatch(next, collectArrivalTriggers(next, 'whenCreateUnit', owner, token.instanceId))
}

/** Draw `n` cards for a player (takes what's there if the deck is short). */
export function drawCards(state: GameState, owner: PlayerId, n: number): GameState {
  const p = state.players[owner]
  const drawn = p.deck.slice(0, n)
  if (drawn.length === 0) return state // nothing drawn → not a draw event
  const next = recordCardsDrawn({
    ...state,
    players: { ...state.players, [owner]: { ...p, hand: [...p.hand, ...drawn], deck: p.deck.slice(drawn.length) } },
  }, owner, drawn.length)
  // "When you draw 1 or more cards" (Axe Woves) — once per event, however many cards.
  //
  // Fired on BOTH players' units, because the point is also printed from the far side ("when an
  // opponent draws 1 or more cards", Crosshair) and a listener that only ever saw its own
  // controller's draws could not express that. Who drew is in `ctx.drawingPlayer`, and every
  // registration compares it against `ctx.owner` rather than assuming one side.
  const ctx = { drawingPlayer: owner, cardsDrawn: drawn.length }
  const heard = fireUnitsTrigger(fireUnitsTrigger(next, 'whenDrawCards', owner, ctx), 'whenDrawCards', opponentOf(owner), ctx)
  // "When you draw this card" (Rey): each drawn card's own ability, from the hand it has just reached.
  return fireBatch(heard, drawn.flatMap((cardId, i) => collectCardTriggers('whenDrawn', cardId, owner, `drawn-${cardId}-${i}`, { drawingPlayer: owner })))
}

/** Every ability `owner`'s units have at `point`: one event, so one batch. */
export function collectUnitsTrigger(state: GameState, point: TriggerPoint, owner: PlayerId, ctx?: TriggerContext): PendingTrigger[] {
  return state.players[owner].units.flatMap(u => collectUnitTriggers(state, point, u, owner, ctx))
}

/** Fire `point` on every unit `owner` controls, as one ordered batch. */
export function fireUnitsTrigger(state: GameState, point: TriggerPoint, owner: PlayerId, ctx?: TriggerContext): GameState {
  return fireBatch(state, collectUnitsTrigger(state, point, owner, ctx))
}

/**
 * Return a unit from the board to its owner's hand (Purrgil Ultra). The unit's card goes to
 * hand (a token unit can't return — it ceases to exist); its card-upgrades go to their owners'
 * discards; token upgrades vanish. No-op if the unit isn't in play.
 */
export function returnUnitToHand(state: GameState, instanceId: string): GameState {
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const u = state.players[owner].units.find(x => x.instanceId === instanceId)
    if (!u) continue
    if (protectedFromEnemyAbility(state, u, owner, state.resolvingSource?.controller, 'return')) return state
    // The card returns to its OWNER's hand, which may not be its controller (a stolen unit).
    const cardOwner = u.owner ?? owner
    note(state, { kind: 'leave', unit: unitRef(u, owner), how: 'returned' })
    let next = updatePlayer(state, owner, { units: state.players[owner].units.filter(x => x.instanceId !== instanceId) })
    if (!isTokenCard(physicalCardOf(u))) {
      next = updatePlayer(next, cardOwner, { hand: [...next.players[cardOwner].hand, physicalCardOf(u)] })
    }
    for (const up of u.upgrades) next = sendAttachmentFromPlay(next, up, 'discard')
    next = recordUnitLeftPlay(next, owner, u.cardId, u.isLeader)
    // Leaving play releases whatever it had captured.
    next = releaseCaptured(next, u.captured ?? [])
    return fireBatch(next, collectLeavesPlay(next, u, owner))
  }
  return state
}

/** "When a unit leaves play" (Boba Fett), heard on both sides: `unit` has just left `controller`'s control. */
export function collectLeavesPlay(state: GameState, unit: UnitState, controller: PlayerId): PendingTrigger[] {
  const ctx = { unitLeftPlay: { unit, controller } }
  return [controller, opponentOf(controller)].flatMap(p => [
    ...collectPlayerTriggers(state, 'whenUnitLeavesPlay', p, ctx),
    ...collectUnitsTrigger(state, 'whenUnitLeavesPlay', p, ctx),
  ])
}

/**
 * Bring one captured card back into play (CR 33.3), under its OWN owner's control — not necessarily
 * the guardian's controller, since an enemy unit can be captured. Exhausted (ready where that side
 * has a `rescuedEnterReady` card in play), in its own arena. It is
 * not being *played*, so nothing that keys off playing happens: no "When Played" (or play/create)
 * trigger, no Shielded shield token, no Ambush attack, and no cost. It IS entering play, though
 * (CR 7.1: a card enters play when it moves from an out-of-play zone to an in-play zone), so it
 * counts as having entered play this phase and raises the arrival triggers that read an entry rather
 * than a play.
 */
function enterCapturedCard(state: GameState, captured: CapturedCard): GameState {
  const { cardId, owner } = captured
  // "Friendly units that are rescued enter play ready" (DJ), read off the side it returns to.
  const ready = state.players[owner].units.some(u => abilityCardIds(state, u).some(id => getCardDefinition(id)?.rescuedEnterReady?.(state, u) ?? false))
  // rescued units arrive exhausted unless an ability says otherwise
  return putUnitIntoPlay(state, owner, cardId, !ready)
}

/**
 * Put `cardId` into play as a unit under `owner`'s control without playing it (a rescued card, Asajj
 * Ventress from hand): no cost, no When Played. It counts as having entered play this phase and
 * raises the arrival triggers that read an entry rather than a play. The card has already left
 * wherever it was; the caller takes it out.
 */
export function putUnitIntoPlay(state: GameState, owner: PlayerId, cardId: string, exhausted: boolean): GameState {
  const card = state.cards[cardId]
  const instanceId = `u${state.instanceCounter}`
  let next: GameState = {
    ...state,
    instanceCounter: state.instanceCounter + 1,
    players: {
      ...state.players,
      [owner]: {
        ...state.players[owner],
        units: [...state.players[owner].units, {
          instanceId,
          cardId,
          arena: card?.arena ?? 'ground',
          damage: 0,
          exhausted,
          isLeader: false,
          upgrades: [],
        }],
      },
    },
  }
  note(state, { kind: 'enter', unit: { instanceId, cardId, controller: owner } })
  // Each card put into play is its own arrival, so each gets its own batch, as a created token does.
  next = recordUnitEntered(next, owner, instanceId)
  return fireBatch(next, collectArrivalTriggers(next, undefined, owner, instanceId))
}

/**
 * The attack in progress goes on with `toId` as its attacker in place of `fromId` (Asajj Ventress
 * "put into play as the attacker"): the suspended combat, the attacking marker, and the batch the
 * attack set aside, which is put back when that attack ends.
 */
export function handOverAttack(state: GameState, fromId: string, toId: string): GameState {
  const held = state.heldTriggers ?? []
  return {
    ...state,
    ...(state.attackingInstanceId === fromId ? { attackingInstanceId: toId } : {}),
    ...(state.pendingAttack?.attackerId === fromId ? { pendingAttack: { ...state.pendingAttack, attackerId: toId } } : {}),
    ...(held.some(h => h.attackerId === fromId) ? { heldTriggers: held.map(h => (h.attackerId === fromId ? { ...h, attackerId: toId } : h)) } : {}),
  }
}

/**
 * Release every card a guardian had captured (CR 33.4 — the guardian left play), each back into play
 * under its own owner. Token cards can't come back: they were set aside when captured (CR 33.5) and
 * never made it into this list, so there is nothing here to skip.
 */
export function releaseCaptured(state: GameState, captured: CapturedCard[]): GameState {
  let next = state
  for (const c of captured) next = enterCapturedCard(next, c)
  return next
}

/** The guardian's captured list, wherever it lives. Empty if the guardian isn't in play (a unit) or
 *  doesn't exist (an unrecognised base owner never happens in a 2-player game). */
function capturedListAt(state: GameState, holder: CaptureHolder): CapturedCard[] {
  if (holder.kind === 'base') return state.players[holder.owner].base.captured ?? []
  return findUnit(state, holder.instanceId)?.unit.captured ?? []
}

/** Overwrite a guardian's captured list in place. No-op if the guardian (a unit) has left play. */
function setCapturedListAt(state: GameState, holder: CaptureHolder, list: CapturedCard[]): GameState {
  if (holder.kind === 'base') {
    const base = state.players[holder.owner].base
    return updatePlayer(state, holder.owner, { base: { ...base, captured: list } })
  }
  const found = findUnit(state, holder.instanceId)
  if (!found) return state
  return patchUnit(state, found.owner, holder.instanceId, u => ({ ...u, captured: list }))
}

/** Add one card to whatever `holder` already guards (a unit or a base alike), appended after it.
 *  Shared by `captureUnit`/`baseCapturesUnit` and Bothan-5's own `mayCapture` choice (#707), which
 *  captures a card straight out of a discard pile rather than out of play. */
export function appendCaptured(state: GameState, holder: CaptureHolder, captured: CapturedCard): GameState {
  return setCapturedListAt(state, holder, [...capturedListAt(state, holder), captured])
}

/**
 * Rescue one specific captured card from under `holder` (CR 33.3 — Unexpected Escape, Cad Bane's
 * On Attack, and any other targeted rescue). No-op if `holder` isn't guarding that card. Matches the
 * first entry with this `cardId`: two captured copies of the same non-unique card under one guardian
 * are otherwise indistinguishable, which is the same "first match" the discard pile already lives with.
 * `owner` narrows it to a card that player owns ("a card they own", Cad Bane), since one guardian can
 * hold copies of one card from both sides.
 */
export function rescueCaptured(state: GameState, holder: CaptureHolder, cardId: string, owner?: PlayerId): GameState {
  const list = capturedListAt(state, holder)
  const idx = list.findIndex(c => c.cardId === cardId && (owner === undefined || c.owner === owner))
  if (idx === -1) return state
  const next = setCapturedListAt(state, holder, [...list.slice(0, idx), ...list.slice(idx + 1)])
  return enterCapturedCard(next, list[idx])
}

/** Discard one specific captured card from under `holder` (Altering the Deal), straight to its own
 *  owner's discard pile rather than back into play. No-op if `holder` isn't guarding that card. */
export function discardCaptured(state: GameState, holder: CaptureHolder, cardId: string): GameState {
  const list = capturedListAt(state, holder)
  const idx = list.findIndex(c => c.cardId === cardId)
  if (idx === -1) return state
  const { owner } = list[idx]
  const next = setCapturedListAt(state, holder, [...list.slice(0, idx), ...list.slice(idx + 1)])
  note(state, { kind: 'discard', owner, cardIds: [cardId] })
  return updatePlayer(next, owner, { discard: [...next.players[owner].discard, cardId] })
}

/**
 * Resolve a capture attempt against `targetInstanceId` for a guardian controlled by `guardianOwner`
 * (CR 33.1): protection and replacement effects first, then the target's consequences — its upgrades
 * defeated, its own damage moot (it isn't stored once out of play), whatever IT was guarding released
 * (CR 33.4 — capturing is also the target leaving play), and the "leaves play" trigger, but NOT
 * `whenDefeated`: a captured unit was never defeated. Returns the `CapturedCard` to place under the
 * guardian, or nothing when the attempt fizzles: the target isn't in play, is protected, was replaced
 * by something else, or was a token (CR 33.5 — set aside instead of guarded).
 */
function attemptCapture(state: GameState, targetInstanceId: string, guardianOwner: PlayerId): { state: GameState; captured?: CapturedCard } {
  const found = findUnit(state, targetInstanceId)
  if (!found) return { state } // CR 33.1.a's mirror: nothing to capture
  const { owner: controller, unit: target } = found
  const cardOwner = target.owner ?? controller
  if (protectedFromEnemyAbility(state, target, cardOwner, guardianOwner, 'capture')) return { state }
  for (const id of abilityCardIds(state, target)) {
    const replaced = getCardDefinition(id)?.captureReplacement?.(state, target)
    if (replaced) return { state: replaced }
  }
  note(state, { kind: 'leave', unit: unitRef(target, controller), how: 'captured' })
  let next = updatePlayer(state, controller, { units: state.players[controller].units.filter(u => u.instanceId !== targetInstanceId) })
  for (const up of target.upgrades) next = sendAttachmentFromPlay(next, up, 'discard')
  const lostUpgrades = target.upgrades.filter(u => state.cards[u.cardId]?.type !== 'token' && !escapesDefeat(u))
  if (lostUpgrades.length > 0) next = fireUpgradesDefeated(next, lostUpgrades.map(u => u.owner), lostUpgrades)
  next = recordUnitLeftPlay(next, controller, target.cardId, target.isLeader)
  next = releaseCaptured(next, target.captured ?? [])
  next = fireBatch(next, collectLeavesPlay(next, target, controller))
  // Bounty (CR 13): capture is the other half of "defeated or captured", collected under the
  // captured card's own OPPONENT (its owner's opponent, not necessarily the guardian's controller —
  // an enemy unit can capture a friendly one). #466 built no capture trigger point; this is it, added
  // for #467 rather than speculatively, since nothing else needs "when this unit is captured" yet.
  next = fireBatch(next, collectUnitTriggers(next, 'bounty', target, opponentOf(cardOwner), { bountyUnit: target }))
  if (isTokenCard(physicalCardOf(target))) return { state: next } // CR 33.5: set aside, nothing to guard
  return { state: next, captured: { cardId: physicalCardOf(target), owner: cardOwner } }
}

/** `capturerInstanceId`'s unit captures `targetInstanceId` (CR 33). No-op if the capturer itself has
 *  left play (CR 33.1.a) — checked here, since `attemptCapture` may otherwise still remove the target. */
export function captureUnit(state: GameState, capturerInstanceId: string, targetInstanceId: string): GameState {
  const capturer = findUnit(state, capturerInstanceId)
  if (!capturer) return state
  const { state: next, captured } = attemptCapture(state, targetInstanceId, capturer.owner)
  return captured ? appendCaptured(next, { kind: 'unit', instanceId: capturerInstanceId }, captured) : next
}

/** `baseOwner`'s base captures `targetInstanceId` (Arrest is the only printed card that does this). */
export function baseCapturesUnit(state: GameState, baseOwner: PlayerId, targetInstanceId: string): GameState {
  const { state: next, captured } = attemptCapture(state, targetInstanceId, baseOwner)
  return captured ? appendCaptured(next, { kind: 'base', owner: baseOwner }, captured) : next
}

/** Exhaust one ready resource of `owner` (Mandalorian Scout). No-op if none is ready. */
export function exhaustReadyResource(state: GameState, owner: PlayerId): GameState {
  const p = state.players[owner]
  const idx = p.resources.findIndex(r => !r.exhausted)
  if (idx === -1) return state
  return { ...state, players: { ...state.players, [owner]: { ...p, resources: p.resources.map((r, i) => (i === idx ? { ...r, exhausted: true } : r)) } } }
}

/** Ready a unit (clear its exhausted flag) wherever it is (Grand Admiral Thrawn). No-op if not in play. */
export function readyUnit(state: GameState, instanceId: string): GameState {
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const unit = state.players[owner].units.find(u => u.instanceId === instanceId)
    if (unit) {
      if (unitCannotReady(state, unit)) return state
      const next = updatePlayer(state, owner, { units: state.players[owner].units.map(u => (u.instanceId === instanceId ? { ...u, exhausted: false } : u)) })
      // "When an enemy unit readies during the action phase" (Rex's DC-17s): the other side's units
      // react. Only for an actual readying (the unit was exhausted) and only during the action phase.
      if (unit.exhausted && next.phase === 'action') {
        return fireBatch(next, collectUnitsTrigger(next, 'whenEnemyUnitReadies', opponentOf(owner), { targetInstanceId: instanceId }))
      }
      return next
    }
  }
  return state
}

/** True while something on the unit says it can't ready (Frozen in Carbonite; Cantwell Arrestor Cruiser). */
export function unitCannotReady(state: GameState, unit: UnitState): boolean {
  if ((state.lastingEffects ?? []).some(e =>
    e.cannotReady && e.targetInstanceId === unit.instanceId && (!e.whileSourceInPlay || findUnit(state, e.whileSourceInPlay) !== undefined))) return true
  return abilityCardIds(state, unit).some(id => getCardDefinition(id)?.cannotReady?.(state, unit) ?? false)
}

/** Ready one exhausted resource of `owner` (Emperor's Messenger). No-op if none is exhausted. */
export function readyResource(state: GameState, owner: PlayerId): GameState {
  const p = state.players[owner]
  const idx = p.resources.findIndex(r => r.exhausted)
  if (idx === -1) return state
  return { ...state, players: { ...state.players, [owner]: { ...p, resources: p.resources.map((r, i) => (i === idx ? { ...r, exhausted: false } : r)) } } }
}

/** Move the top `n` cards of a player's deck to the bottom, preserving order (Clan Wren Loyalist). */
export function bottomTopCards(state: GameState, owner: PlayerId, n: number): GameState {
  const p = state.players[owner]
  const top = p.deck.slice(0, n)
  if (top.length === 0) return state
  return { ...state, players: { ...state.players, [owner]: { ...p, deck: [...p.deck.slice(top.length), ...top] } } }
}

/** Discard the card at `handIndex` from a player's hand to their discard pile. No-op if out of range. */
export function discardFromHand(state: GameState, owner: PlayerId, handIndex: number): GameState {
  return discardCards(state, owner, 'hand', [handIndex])
}

/**
 * Discard the cards at `indices` of `owner`'s hand or deck: the one door for "discard a card from your
 * hand / deck". Indices out of range are ignored, and the cards reach the pile in index order.
 */
export function discardCards(state: GameState, owner: PlayerId, from: DiscardedFrom, indices: number[]): GameState {
  const zone = state.players[owner][from]
  const at = indices.filter(i => i >= 0 && i < zone.length).sort((a, b) => a - b)
  if (at.length === 0) return state
  const taken = updatePlayer(state, owner, { [from]: zone.filter((_, i) => !at.includes(i)) })
  return discardTaken(taken, owner, from, at.map(i => zone[i]))
}

/**
 * Put `cardIds` into `owner`'s discard pile as discarded from their hand or deck, where the caller has
 * already taken them out of it: a search holds its window aside while the picks are made, so the cards
 * are no longer in the deck by the time they are discarded. Everything that makes a discard a discard
 * is here: the phase record, the "when you discard" event on both sides, and each card's own "when this
 * is discarded" from the pile it has just reached.
 */
export function discardTaken(state: GameState, owner: PlayerId, from: DiscardedFrom, cardIds: string[]): GameState {
  if (cardIds.length === 0) return state
  note(state, { kind: 'discard', owner, cardIds })
  const next = recordDiscarded(updatePlayer(state, owner, { discard: [...state.players[owner].discard, ...cardIds] }), owner, from, cardIds)
  const ctx: TriggerContext = { discard: { player: owner, from, cardIds } }
  const heard = [owner, opponentOf(owner)].flatMap(p => [...collectPlayerTriggers(next, 'whenDiscard', p, ctx), ...collectUnitsTrigger(next, 'whenDiscard', p, ctx)])
  const own = cardIds.flatMap((cardId, i) => collectCardTriggers('whenDiscarded', cardId, owner, `discarded-${cardId}-${i}`, ctx))
  return fireBatch(next, [...heard, ...own])
}

/**
 * **The one door for revealing cards out of a hand**: `player` has just shown `cardIds`, which stay
 * where they are. Each call is one event, however many cards it showed ("when you reveal 1 or more
 * cards from your hand", Padmé Amidala), heard by the revealing player's undeployed leader, base and
 * units. Revealing nothing is not a reveal. A card revealed off a deck (a search, a look at the top
 * card) does not come through here, and neither does a hand an opponent only looks at.
 */
export function revealedFromHand(state: GameState, player: PlayerId, cardIds: string[]): GameState {
  if (cardIds.length === 0) return state
  note(state, { kind: 'reveal', player, cardIds })
  const ctx: TriggerContext = { reveal: { player, cardIds } }
  return fireBatch(state, [...collectPlayerTriggers(state, 'whenReveal', player, ctx), ...collectUnitsTrigger(state, 'whenReveal', player, ctx)])
}

/**
 * Defeat EVERY `tokenCardId` token on a unit: the "it was spent" form (#419).
 *
 * A Shield soaking damage and an Advantage token finishing a combat are both DEFEATS, as each token
 * card says, so they must settle the same consequences a card-upgrade's defeat does: the phase is
 * marked for Baylan Skoll and "when a friendly upgrade is defeated" fires (Zeb Orrelios) for each
 * token's OWNER, who need not be the host's controller. They were previously filtered out of the
 * `upgrades` array in place, which settled nothing. Tokens cease to exist, so nothing is discarded.
 *
 * One reaction per token, as `fireUpgradesDefeated` does throughout: spending three Advantage
 * tokens on one attack defeats three upgrades, so Zeb Orrelios fires three times.
 */
export function defeatTokensOn(state: GameState, owner: PlayerId, instanceId: string, tokenCardId: string): GameState {
  const host = state.players[owner].units.find(u => u.instanceId === instanceId)
  const spent = host?.upgrades.filter(a => a.cardId === tokenCardId) ?? []
  if (!host || spent.length === 0) return state
  note(state, { kind: 'lose', on: unitRef(host, owner), cardIds: spent.map(a => a.cardId) })
  const next = updatePlayer(state, owner, {
    units: state.players[owner].units.map(u =>
      u.instanceId === instanceId ? { ...u, upgrades: u.upgrades.filter(a => a.cardId !== tokenCardId) } : u,
    ),
  })
  return fireUpgradesDefeated(next, spent.map(a => a.owner))
}

/**
 * Defeat the first upgrade with `cardId` on a unit: remove it from the unit;
 * a card-upgrade goes to its OWNER's discard, a token simply ceases to exist. A no-op
 * if the unit or upgrade is gone (e.g. the host was already defeated). Used by
 * self-sacrificing upgrades like Grav Charge.
 */
export function defeatUpgrade(state: GameState, instanceId: string, cardId: string): GameState {
  const found = findUnit(state, instanceId)
  if (!found) return state
  const idx = found.unit.upgrades.findIndex(a => a.cardId === cardId)
  if (idx === -1) return state
  const removed = found.unit.upgrades[idx]
  note(state, { kind: 'lose', on: unitRef(found.unit, found.owner), cardIds: [cardId] })

  const next = patchUnit(state, found.owner, instanceId, u => ({ ...u, upgrades: u.upgrades.filter((_, i) => i !== idx) }))
  return defeatAttachment(next, removed)
}

/**
 * Defeat the first upgrade with `cardId` on `baseOwner`'s base: the base-zone form of `defeatUpgrade`.
 * A card upgrade goes to its OWNER's discard pile, a token ceases to exist, and "when a friendly upgrade
 * is defeated" fires for its owner. A no-op if the upgrade is no longer there.
 */
export function defeatBaseUpgrade(state: GameState, baseOwner: PlayerId, cardId: string, replaceable = true): GameState {
  return defeatUpgradeAt(state, baseHostId(baseOwner), (state.players[baseOwner].base.upgrades ?? []).findIndex(a => a.cardId === cardId), replaceable)
}

/**
 * "If an upgrade on your base would be defeated, you may defeat this unit instead" (Vice Admiral
 * Rampart): the defeat waits on a `mayDefeatInstead` choice, and the upgrade stays until it is answered.
 * The caller carries on either way, since a replaced cost is still paid and the text after "If you do"
 * still resolves. Undefined when no unit of the base's controller can stand in.
 */
function offerDefeatInstead(state: GameState, baseOwner: PlayerId, upgradeCardId: string): GameState | undefined {
  const standIn = state.players[baseOwner].units.find(u =>
    abilityCardIds(state, u).some(id => getCardDefinition(id)?.defeatsInsteadOfBaseUpgrade?.(state, u) ?? false))
  if (!standIn) return undefined
  return pushChoice(state, { kind: 'mayDefeatInstead', id: `instead-${standIn.instanceId}`, controller: baseOwner, unitId: standIn.instanceId, baseOwner, upgradeCardId })
}

/** Remove the upgrade at `index` from `baseOwner`'s base, returning it with the new state. */
function detachBaseUpgrade(state: GameState, baseOwner: PlayerId, index: number): { next: GameState; removed?: UpgradeAttachment } {
  const base = state.players[baseOwner].base
  const removed = base.upgrades?.[index]
  if (!removed) return { next: state }
  const left = base.upgrades!.filter((_, i) => i !== index)
  return { next: updatePlayer(state, baseOwner, { base: { ...base, upgrades: left.length > 0 ? left : undefined } }), removed }
}

/** The upgrade an `UpgradeRef`'s host and position name, on a unit or a base, if it is still there. */
export function upgradeAt(state: GameState, hostId: string, index: number): UpgradeAttachment | undefined {
  const baseOwner = baseHostOwner(hostId)
  return baseOwner ? state.players[baseOwner].base.upgrades?.[index] : findUnit(state, hostId)?.unit.upgrades[index]
}

/**
 * Defeat the upgrade at position `index` on a unit or, for `baseHostId(owner)`, on that base: the
 * precise-instance form of `defeatUpgrade`, so a chosen upgrade (e.g. one of two identical Advantage
 * tokens) is removed exactly. A card-upgrade goes to its owner's discard; a token ceases to exist.
 * No-op if the host or index is gone.
 *
 * On a base, a unit that stands in for the upgrade (Vice Admiral Rampart) is offered first unless
 * `replaceable` is false, which the answer to that offer uses to defeat the upgrade itself.
 */
export function defeatUpgradeAt(state: GameState, instanceId: string, index: number, replaceable = true): GameState {
  const baseOwner = baseHostOwner(instanceId)
  if (baseOwner) {
    const { next, removed } = detachBaseUpgrade(state, baseOwner, index)
    if (!removed) return state
    const instead = replaceable ? offerDefeatInstead(state, baseOwner, removed.cardId) : undefined
    if (instead) return instead
    note(state, { kind: 'lose', on: baseOwner, cardIds: [removed.cardId] })
    return defeatAttachment(next, removed)
  }
  const found = findUnit(state, instanceId)
  const removed = found?.unit.upgrades[index]
  if (!found || !removed) return state
  if (upgradeProtectedFromEnemyAbility(state, instanceId, index, state.resolvingSource?.controller, 'defeat')) return state
  note(state, { kind: 'lose', on: unitRef(found.unit, found.owner), cardIds: [removed.cardId] })
  const next = patchUnit(state, found.owner, instanceId, u => ({ ...u, upgrades: u.upgrades.filter((_, i) => i !== index) }))
  return defeatAttachment(next, removed)
}

/**
 * Return the upgrade at `index` to **its owner's** hand (Jabba the Hutt, Full of Surprises), which
 * may not be the host unit's controller.
 *
 * A TOKEN upgrade has no card to put in a hand, so it is DEFEATED instead (#401). That routes
 * through `defeatUpgradeAt`, so "when a friendly upgrade is defeated" fires for the token's owner;
 * it used to be deleted silently, firing nothing. Returning a real card is still not a defeat, so
 * that path fires no trigger.
 */
export function returnUpgradeToHand(state: GameState, instanceId: string, index: number): GameState {
  const baseOwner = baseHostOwner(instanceId)
  if (baseOwner) {
    const { next, removed } = detachBaseUpgrade(state, baseOwner, index)
    if (!removed) return state
    if (state.cards[removed.cardId]?.type === 'token') return defeatUpgradeAt(state, instanceId, index)
    note(state, { kind: 'lose', on: baseOwner, cardIds: [removed.cardId] })
    return sendAttachmentFromPlay(next, removed, 'hand')
  }
  const found = findUnit(state, instanceId)
  const removed = found?.unit.upgrades[index]
  if (!found || !removed) return state
  if (state.cards[removed.cardId]?.type === 'token') return defeatUpgradeAt(state, instanceId, index)
  if (upgradeProtectedFromEnemyAbility(state, instanceId, index, state.resolvingSource?.controller, 'return')) return state
  note(state, { kind: 'lose', on: unitRef(found.unit, found.owner), cardIds: [removed.cardId] })
  const next = patchUnit(state, found.owner, instanceId, u => ({ ...u, upgrades: u.upgrades.filter((_, i) => i !== index) }))
  return sendAttachmentFromPlay(next, removed, 'hand')
}

/**
 * Move one copy of `cardId` from a player's discard pile to their hand. A no-op if it isn't there.
 * Card type does not matter: Blade of Talzin returns itself as an upgrade, Darth Sion as a unit that
 * was defeated at 7 or more power.
 */
export function returnCardFromDiscardToHand(state: GameState, owner: PlayerId, cardId: string): GameState {
  const p = state.players[owner]
  const idx = p.discard.indexOf(cardId)
  if (idx === -1) return state
  return {
    ...state,
    players: { ...state.players, [owner]: { ...p, discard: p.discard.filter((_, i) => i !== idx), hand: [...p.hand, cardId] } },
  }
}

/** Move one copy of `cardId` from a player's discard pile to the bottom of their deck (Scavenging
 *  Sandcrawler, #602). A no-op if it isn't there. */
export function moveCardFromDiscardToDeckBottom(state: GameState, owner: PlayerId, cardId: string): GameState {
  const p = state.players[owner]
  const idx = p.discard.indexOf(cardId)
  if (idx === -1) return state
  return updatePlayer(state, owner, { discard: p.discard.filter((_, i) => i !== idx), deck: [...p.deck, cardId] })
}

/**
 * Return every card-upgrade on a unit (except `exceptCardId` and tokens) to its
 * OWNER's hand — each upgrade routes to the player who owns it.
 */
export function returnOtherUpgradesToHand(state: GameState, instanceId: string, exceptCardId: string): GameState {
  const found = findUnit(state, instanceId)
  if (!found) return state
  const returned = found.unit.upgrades.filter(u => u.cardId !== exceptCardId && state.cards[u.cardId]?.type !== 'token')
  if (returned.length === 0) return state
  note(state, { kind: 'lose', on: unitRef(found.unit, found.owner), cardIds: returned.map(u => u.cardId) })

  let next = patchUnit(state, found.owner, instanceId, u => ({
    ...u,
    upgrades: u.upgrades.filter(a => !returned.includes(a)),
  }))
  for (const up of returned) next = sendAttachmentFromPlay(next, up, 'hand')
  return next
}

/**
 * What's left of a Disclose requirement after some cards' aspect icons are counted against it
 * (#603). `need` and `contributed` are both flat multisets — a repeated aspect name is a repeated
 * entry, matching how a double-icon card (Chancellor Valorum is printed with two Command icons)
 * counts twice. Each entry in `contributed` cancels at most one matching entry in `need`; order
 * doesn't matter to the result. An empty return means the requirement is fully covered.
 */
export function discloseRemaining(need: readonly string[], contributed: readonly string[]): string[] {
  const left = [...need]
  for (const a of contributed) {
    const i = left.indexOf(a)
    if (i !== -1) left.splice(i, 1)
  }
  return left
}
