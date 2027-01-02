import type { DamageDealt, DamageSource, GameState, IndirectDamageFollowUp, PendingChoice, PendingTrigger, PlayerId, UnitState } from './types'
import { note, unitRef } from './journal'
import { opponentOf, updatePlayer, recordUnitDefeated, recordUnitDamaged, recordDamagePrevented, recordUnitLeftPlay, recordDefeatedWhileAttacking, pushChoice, recordIndirectDamageDealt, physicalCardOf } from './types'
import type { DamagePreventionContext } from './abilities'
import { enqueueTriggers, drainTriggers } from './triggerQueue'
import { effectiveHp } from './stats'
import type { StatContext } from './stats'
import { TOKEN_SHIELD, removeFirst, hasToken } from './tokenUpgrades'
import { isTokenCard } from './tokenUnits'
import { abilityCardIds, collectPlayerTriggers, collectUnitTriggers, getCardDefinition, triggerAbility } from './abilities'
import { fireUpgradesDefeated, damageIsUnpreventable, releaseCaptured, damageDealer, collectDamageDealt, collectLeavesPlay, abilityDamageBonus, protectedFromEnemyAbility, indirectDamageBonus, indirectDamageAssignedByDealer, sendAttachmentFromPlay, escapesDefeat } from './effects'

/**
 * How much of an instance of damage the cards in play stop before it lands (Cassian Andor, Boba
 * Fett's Armor, Malakili, Umbaran Mobile Cannon). Every unit on both sides is asked, since a
 * preventer can be the target itself, an upgrade on it, or another unit entirely; the total can
 * never exceed the damage. Unpreventable damage never reaches here.
 */
function preventedDamage(state: GameState, target: UnitState, amount: number, ctx: DamagePreventionContext): number {
  let prevented = 0
  for (const side of ['player', 'opponent'] as PlayerId[]) {
    for (const self of state.players[side].units) {
      for (const cardId of abilityCardIds(state, self)) {
        prevented += getCardDefinition(cardId)?.preventUnitDamage?.(state, self, target, amount, ctx) ?? 0
      }
    }
  }
  // "For this phase, if damage would be dealt to that unit, prevent 1 of that damage" (Finn), and
  // "prevent all combat damage that would be dealt to this unit for this attack" (Aayla Secura).
  for (const e of state.lastingEffects ?? []) {
    if (e.targetInstanceId !== target.instanceId) continue
    if (e.preventEach) prevented += e.preventEach
    if (e.preventCombat && ctx.byCombat) prevented += amount
  }
  return Math.min(amount, Math.max(0, prevented))
}

/**
 * True while the unit isn't defeated by having no remaining HP: a lasting effect (The Tragedy of Plagueis)
 * or its own card (Chirrut Îmwe, during the action phase). When the condition lapses, the state-based
 * sweep defeats it.
 */
function survivesNoHp(state: GameState, unit: UnitState): boolean {
  return (state.lastingEffects ?? []).some(e => e.survivesNoHp && e.targetInstanceId === unit.instanceId)
    || abilityCardIds(state, unit).some(id => getCardDefinition(id)?.survivesNoHp?.(state, unit) ?? false)
}

/**
 * True for a unit the next state-based sweep will defeat: its damage has reached its current HP, which a
 * stat reduction (a Weakness token, Morgan Elsbeth's -2/-2) can do with no damage dealt.
 */
export function isDoomed(state: GameState, unit: UnitState): boolean {
  return unit.damage >= effectiveHp(state, unit) && !survivesNoHp(state, unit)
}

/** Product of the damage multipliers the unit's card and upgrades contribute. */
function damageMultiplier(state: GameState, unit: UnitState): number {
  let m = 1
  for (const cardId of abilityCardIds(state, unit)) {
    m *= getCardDefinition(cardId)?.damageMultiplier?.(state, unit) ?? 1
  }
  return m
}

/** Extra damage the unit's card and upgrades add to one instance it takes (Vigil). */
function extraDamageTaken(state: GameState, unit: UnitState, ctx: DamagePreventionContext): number {
  return abilityCardIds(state, unit).reduce((sum, cardId) => sum + (getCardDefinition(cardId)?.extraDamageTaken?.(state, unit, ctx) ?? 0), 0)
}

/**
 * Combat resolution and damage-dealing. Extracted from `resolve.ts` so
 * that card abilities can deal damage (via `dealDamageToUnit`) without importing
 * the whole resolver — breaking what would otherwise be an `effects`/`cardDefinitions`
 * ↔ `resolve` import cycle.
 */

/**
 * Apply damage to a player's units, defeating any with damage ≥ HP (CR 1.9.6).
 * Fires each defeated unit's (and its upgrades') `whenDefeated` abilities after
 * the unit has left play.
 *
 * `defer` holds the trigger batch open for a caller that is still adding to it. The combat damage step
 * is ONE event: attacker and defender are damaged by two calls, but the units they defeat die
 * simultaneously and their abilities are ordered as a single batch (CR 1.9.10). Draining after the
 * first call would resolve the defender's ability before the attacker's had even been collected, which
 * is precisely the eager dispatch this queue exists to stop. A lone call is a whole event, so it drains
 * itself and behaves exactly as it always did.
 */
export function applyUnitDamage(state: GameState, owner: PlayerId, damaged: Map<string, number>, byCombat = false, statCtx: StatContext = {}, source?: DamageSource, defer = false): GameState {
  // Unpreventable damage ignores Shields entirely — the token isn't even spent (Gorian Shard).
  const unpreventable = damageIsUnpreventable(state, source)
  const p = state.players[owner]
  const survivors: UnitState[] = []
  const defeated: UnitState[] = []
  // Every unit actually dealt damage, survivor or not, for the damage event.
  const dealt: DamageDealt['units'] = []
  const damagedIds: string[] = []
  // Spending a shield DEFEATS the token (#419), so its owner reacts just as they would to a card
  // upgrade dying. Collected here and settled in `finishDefeats` alongside the upgrades lost to
  // defeats, so the whole damage event resolves its reactions in one pass.
  const spentShieldOwners: PlayerId[] = []
  // Units whose incoming damage a card stopped, for the preventions that only fire once a phase.
  const preventedIds: string[] = []
  // Units whose "prevent the next N" lasting effect this damage used up.
  const preventNextSpent: string[] = []

  // "Can't be damaged by enemy card abilities" (Lurking TIE Phantom) is a hard block, asked only for
  // ability damage (never combat, which no printed instance of this text reaches) and only when the
  // damage is attributed — the same `source ?? state.resolvingSource` fallback `abilityDamageBonus`
  // and `damageDealer` already use to name who dealt it.
  const attacker = byCombat ? undefined : (source ?? state.resolvingSource)?.controller
  for (const u of p.units) {
    let extra = damaged.get(u.instanceId) ?? 0
    if (extra > 0 && protectedFromEnemyAbility(state, u, owner, attacker, 'damage')) extra = 0
    // Damage-taken multipliers (e.g. Deadly Vulnerability ×2) scale the instance.
    if (extra > 0) {
      extra *= damageMultiplier(state, u)
      // Prevention settles BEFORE the Shield token: damage a card prevents is never dealt, so no
      // shield is spent soaking it and the unit was not "dealt damage this phase" either.
      if (!unpreventable) {
        const stopped = preventedDamage(state, u, extra, { source, byCombat })
        if (stopped > 0) {
          extra -= stopped
          preventedIds.push(u.instanceId)
        }
      }
      // "The next time it would be dealt damage, prevent N of it" (Shien Flurry), spent on this instance.
      const preventNext = (state.lastingEffects ?? []).filter(e => e.preventNext && e.targetInstanceId === u.instanceId)
      if (extra > 0 && !unpreventable && preventNext.length > 0) {
        extra = Math.max(0, extra - preventNext.reduce((sum, e) => sum + (e.preventNext ?? 0), 0))
        preventNextSpent.push(u.instanceId)
      }
      // "Deal that much damage plus 1 instead" (Vigil). The unit's controller orders replacement
      // effects, so prevention goes first: damage prevented to nothing is never dealt.
      if (extra > 0) extra += extraDamageTaken(state, u, { source, byCombat })
      if (extra > 0) damagedIds.push(u.instanceId)
    }
    let upgrades = u.upgrades
    // A shield token prevents one instance of incoming damage, then is defeated.
    if (extra > 0 && !unpreventable && hasToken(upgrades, TOKEN_SHIELD)) {
      const shield = upgrades.find(a => a.cardId === TOKEN_SHIELD)!
      upgrades = removeFirst(upgrades, a => a.cardId === TOKEN_SHIELD)
      spentShieldOwners.push(shield.owner)
      note(state, { kind: 'lose', on: unitRef(u, owner), cardIds: [TOKEN_SHIELD] }, source)
      extra = 0
    }
    const total = u.damage + extra
    const next = extra > 0 || upgrades !== u.upgrades ? { ...u, damage: total, upgrades } : u
    // `statCtx` lets the combat defeat check see combat-only debuffs (Scion Shuttle's -1-1).
    const dies = total >= effectiveHp(state, next, statCtx) && !survivesNoHp(state, u)
    if (dies) defeated.push(next)
    else survivors.push(next)
    if (extra > 0) note(state, { kind: 'damage', on: unitRef(u, owner), amount: extra }, source)
    if (extra > 0) dealt.push({ instanceId: u.instanceId, cardId: u.cardId, amount: extra, survived: !dies })
  }

  // The attacker's own combat damage is applied with `attacking` set, which is what "defeated while
  // attacking" reads.
  const queued = state.pendingTriggers?.length ?? 0
  let result = finishDefeats(state, owner, survivors, defeated, byCombat, spentShieldOwners, defer, byCombat && statCtx.attacking === true)
  // The defeats this damage caused were just batched; its damage-dealt abilities join that batch.
  const joinsDefeats = (result.pendingTriggers?.length ?? 0) > queued
  if (preventNextSpent.length > 0) {
    const kept = (result.lastingEffects ?? []).filter(e => !(e.preventNext && preventNextSpent.includes(e.targetInstanceId)))
    result = { ...result, lastingEffects: kept.length > 0 ? kept : undefined }
  }
  // "…a unit that was damaged this phase" (Galvanized Leap) — recorded whether or not it survived.
  for (const id of damagedIds) result = recordUnitDamaged(result, id)
  // "The first time this unit would take damage each phase" (Umbaran Mobile Cannon) counts what was
  // stopped, which is exactly what `damagedUnits` cannot record.
  for (const id of preventedIds) result = recordDamagePrevented(result, id)
  // `byCombat` travels with the event: cards are printed at this point both ways ("dealt damage and
  // survives" vs Tarfful's "dealt COMBAT damage and isn't defeated"), and only the caller knows which.
  // The dealer is read off the board before the damage, while a unit it defeats is still there to name.
  if (dealt.length > 0) {
    const dealer = damageDealer(state, source, byCombat)
    const indirect = (source ?? state.resolvingSource)?.indirect === true
    const event: DamageDealt = { owner, units: dealt, byCombat, ...(dealer ? { dealer } : {}), ...(indirect ? { indirect } : {}) }
    // A unit this damage defeated is no longer there to be collected from, so its own abilities printed
    // without "and survives" are read off the unit as it last was ("when damage is dealt to this unit").
    const fallen = defeated
      .filter(u => dealt.some(d => d.instanceId === u.instanceId))
      .flatMap(u => collectUnitTriggers(result, 'whenDamageDealt', u, owner, { damageDealt: event }).filter(t => triggerAbility(t)?.thoughDefeated))
    result = enqueueTriggers(result, [...collectDamageDealt(result, event), ...fallen], defer || joinsDefeats)
  }
  // Resolve the batch here, which is where it used to resolve. `drainTriggers` stops of its own accord
  // as soon as a player has something to order, so deferral costs nothing when there is no decision:
  // the overwhelmingly common single-ability defeat behaves exactly as it did.
  return defer ? result : drainTriggers(result)
}

/**
 * Remove `defeated` units belonging to `owner` and settle the consequences: non-leader
 * cards to the owner's discard (tokens cease to exist); attached card-upgrades to their own owner's
 * discard; a defeated leader unit back to the base zone exhausted (CR 3.4.5); then fire each unit's
 * `whenDefeated`. Shared by combat damage and direct defeats (`defeatUnit`).
 *
 * `spentShieldOwners` carries shields defeated by soaking this same damage, so they settle in the
 * same pass as the upgrades that went down with their hosts, one reaction each.
 */
function finishDefeats(state: GameState, owner: PlayerId, survivors: UnitState[], defeated: UnitState[], byCombat = false, spentShieldOwners: PlayerId[] = [], sameEvent = false, whileAttacking = false): GameState {
  // Always write `survivors` back — they carry the damage just applied (defeated may be empty).
  const p = state.players[owner]
  // A leader deployed as a Pilot upgrade goes home to its base zone, not to a discard pile, and a
  // Pilot whose defeat is replaced (Luke Skywalker) goes to the ground arena: both route through
  // `sendAttachmentFromPlay`.
  const routedUpgrades = defeated.flatMap(u => u.upgrades).filter(a => state.cards[a.cardId]?.type === 'leader' || escapesDefeat(a))
  const defeatedUpgrades = defeated.flatMap(u => u.upgrades).filter(a => state.cards[a.cardId]?.type !== 'token' && !routedUpgrades.includes(a))
  // "If this unit would be defeated, you may instead attach her ..." (L3-37): off the board undefeated,
  // her upgrades defeated with the rest, and her controller asked where she goes.
  const onBoardAfter = updatePlayer(state, owner, { units: survivors })
  const replacements = defeated.flatMap(u => {
    const targets = isTokenCard(u.cardId) ? [] : getCardDefinition(u.cardId)?.insteadOfDefeat?.(onBoardAfter, u, owner) ?? []
    return targets.length > 0 ? [{ unit: u, targets }] : []
  })
  const replaced = new Set(replacements.map(r => r.unit))
  for (const u of defeated) note(state, { kind: 'leave', unit: unitRef(u, owner), how: replaced.has(u) ? 'replaced' : 'defeated' })

  // A defeated card goes to its OWNER's discard, which is not always its controller's: a unit
  // taken with Rehabilitation is defeated back to the player it was stolen from.
  const cardsFor = (side: PlayerId) => defeated
    .filter(u => !u.isLeader && !isTokenCard(physicalCardOf(u)) && !replaced.has(u) && (u.owner ?? owner) === side)
    .map(physicalCardOf)

  let result = updatePlayer(state, owner, {
    units: survivors,
    discard: [
      ...p.discard,
      ...cardsFor(owner),
      ...defeatedUpgrades.filter(a => a.owner === owner).map(a => a.cardId),
    ],
  })

  const other = opponentOf(owner)
  const othersUpgrades = [...cardsFor(other), ...defeatedUpgrades.filter(a => a.owner === other).map(a => a.cardId)]
  if (othersUpgrades.length > 0) {
    result = updatePlayer(result, other, { discard: [...result.players[other].discard, ...othersUpgrades] })
  }

  if (defeated.some(u => u.isLeader)) {
    const owner2 = result.players[owner]
    result = updatePlayer(result, owner, { leader: { ...owner2.leader, deployed: false, exhausted: true } })
  }
  for (const up of routedUpgrades) result = sendAttachmentFromPlay(result, up, 'discard')

  // A captor leaving play frees what it held, back into play rather than to the discard.
  const released = defeated.flatMap(u => u.captured ?? [])
  if (released.length > 0) result = releaseCaptured(result, released)

  // Upgrades go down with their host, and a shield is defeated by soaking the hit:
  // "when a friendly upgrade is defeated" (Zeb Orrelios) covers both.
  const lostUpgradeOwners = [...defeated.flatMap(u => u.upgrades).filter(a => !escapesDefeat(a)).map(a => a.owner), ...spentShieldOwners]
  const lostCards = defeated.flatMap(u => u.upgrades).filter(a => !escapesDefeat(a) && state.cards[a.cardId]?.type !== 'token')
  if (lostUpgradeOwners.length > 0) result = fireUpgradesDefeated(result, lostUpgradeOwners, lostCards)

  for (const { unit, targets } of replacements) {
    result = pushChoice(result, {
      kind: 'selectUnitThen', intent: 'attach', id: `instead-${unit.instanceId}`, controller: owner, targets, optional: true, hookOnDecline: true,
      text: `attach ${result.cards[unit.cardId]?.name ?? 'this unit'} as an upgrade instead of defeating her`,
      then: { cardId: unit.cardId, owner, step: 'insteadOfDefeat' },
    })
  }

  // Collected rather than fired. This is the only trigger point that can leave abilities owed on BOTH
  // sides at once, so it is where CR 7.6.10 lives; running them here would settle the order before
  // anyone could be asked for it. `drainTriggers` resolves the batch once the action completes.
  const owed: PendingTrigger[] = []
  // "Each unit loses all When Defeated abilities" (Razor Crest), read off the board before these
  // units left it, so one defeated alongside the Razor Crest has lost them too.
  const whenDefeatedBlanked = [state.players.player.units, state.players.opponent.units].some(us =>
    us.some(u => abilityCardIds(state, u).some(id => getCardDefinition(id)?.blanksWhenDefeated === true)))
  for (const dead of defeated.filter(u => !replaced.has(u))) {
    result = recordUnitDefeated(result, owner, dead.cardId) // "defeated this phase" tracking
    result = recordUnitLeftPlay(result, owner, dead.cardId, dead.isLeader)
    if (whileAttacking) result = recordDefeatedWhileAttacking(result, owner)
    const attacking = whileAttacking ? { defeatedWhileAttacking: true } : {}
    const ctx = { defeatedUnit: dead, defeatedByCombat: byCombat, ...attacking }
    if (!whenDefeatedBlanked) owed.push(...collectUnitTriggers(result, 'whenDefeated', dead, owner, ctx))
    // Bounty (CR 13): collected under the OPPONENT, not `owner` — CR 13 treats it as controlled by
    // an opponent of the unit's own controller, the reverse of every other trigger point here.
    owed.push(...collectUnitTriggers(result, 'bounty', dead, opponentOf(owner), { bountyUnit: dead }))
    // "When another friendly unit is defeated" (The Twins) — the controller's surviving units react.
    for (const u of result.players[owner].units) {
      owed.push(...collectUnitTriggers(result, 'whenFriendlyUnitDefeated', u, owner, { defeatedUnit: dead, ...attacking }))
    }
    // ... and so do their base (Sinister War Memorial) and undeployed leader (Luthen Rael).
    owed.push(...collectPlayerTriggers(result, 'whenFriendlyUnitDefeated', owner, { defeatedUnit: dead, ...attacking }))
    // "When an enemy unit is defeated" (Chimaera) — the other side reacts.
    for (const u of result.players[opponentOf(owner)].units) {
      owed.push(...collectUnitTriggers(result, 'whenEnemyUnitDefeated', u, opponentOf(owner), { defeatedUnit: dead, ...attacking }))
    }
    // A defeat is also the unit leaving play (Boba Fett).
    owed.push(...collectLeavesPlay(result, dead, owner))
  }
  // `sameEvent` when the caller is still filling this batch: its remaining calls are simultaneous with
  // this one, not nested under it.
  return enqueueTriggers(result, owed, sameEvent)
}

/**
 * State-based defeats: a unit whose damage has reached its *current* HP — or whose HP has been
 * reduced to 0 — is defeated even though no damage was just dealt. Needed by effects that LOWER HP
 * (Morgan Elsbeth's −2/−2). Uses resting stats, so combat-only debuffs aren't considered here (those
 * are handled by the combat defeat check). Loops until stable, since a whenDefeated can change the
 * board again; bounded so a pathological loop can't hang the game.
 */
export function sweepStateBasedDefeats(state: GameState): GameState {
  let next = state
  for (let pass = 0; pass < 8; pass++) {
    let changed = false
    for (const owner of ['player', 'opponent'] as PlayerId[]) {
      const units = next.players[owner].units
      const doomed = units.filter(u => isDoomed(next, u))
      if (doomed.length === 0) continue
      const doomedIds = new Set(doomed.map(u => u.instanceId))
      // One state-based check defeats both sides at once, so the two owners fill the same batch.
      next = finishDefeats(next, owner, units.filter(u => !doomedIds.has(u.instanceId)), doomed, false, [], true)
      changed = true
    }
    // Drained per pass, so a trigger that changes the board again is seen by the next one, which is
    // what the eager dispatch used to give for free.
    if (changed) next = drainTriggers(next)
    if (!changed) break
  }
  return next
}

/**
 * Defeat several units as ONE event (Superlaser Blast and the other wipes).
 *
 * Looping `defeatUnit` is not the same thing and is the reason this exists: each call drains its own
 * batch, so the second unit's whenDefeated would resolve nested under the first's, and the CR 7.6.10
 * question of which side goes first would never be asked. Collecting both owners' losses with
 * `sameEvent` and draining once is what makes them simultaneous, exactly as `sweepStateBasedDefeats`
 * already does for state-based defeats.
 *
 * Ids that are not in play are ignored, so a caller may pass a snapshot taken before an earlier
 * effect in the same ability removed one.
 *
 * One nuance, measured rather than assumed: called from inside another ability's batch (an event's
 * When Played, which is how every wipe reaches here), that batch has already fixed `triggerTurn` for
 * its layer, so the collected abilities resolve under that decision instead of raising a fresh
 * CR 7.6.10 "who goes first" question. The result is still legal — the active player's own abilities
 * go first, which is one of the two answers they would have been offered — so this is a fidelity
 * nuance rather than a wrong board, and it is not specific to wipes. Called directly the question is
 * raised as normal, which is what `eventsRemainder.test.ts` pins.
 */
export function defeatUnits(state: GameState, instanceIds: string[]): GameState {
  const doomed = new Set(instanceIds)
  // "Can't be defeated by enemy card abilities" (Rey, Cassian Andor) reads the ability doing the
  // defeating off `state.resolvingSource`, the same source `abilityDamageBonus`/`damageDealer` already
  // read — set for the whole duration of the effect that called here, however deep the call chain.
  const attacker = state.resolvingSource?.controller
  let next = state
  let hit = false
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const units = next.players[owner].units
    const targeted = units.filter(u => doomed.has(u.instanceId))
    if (targeted.length === 0) continue
    const dead = targeted.filter(u => !protectedFromEnemyAbility(next, u, owner, attacker, 'defeat'))
    if (dead.length === 0) continue
    const deadIds = new Set(dead.map(u => u.instanceId))
    next = finishDefeats(next, owner, units.filter(u => !deadIds.has(u.instanceId)), dead, false, [], true)
    hit = true
  }
  return hit ? drainTriggers(next) : state
}

/**
 * Defeat units as part of paying for a card (Exploit). The units go now, but what their defeat
 * triggers is handed back rather than resolved: "Abilities that trigger while defeating units using
 * Exploit resolve only after the Play a Card action has finished resolving, at the same time that a
 * unit's When Played abilities resolve" (CR 7.5.16.d). The play fires them in its own batch.
 */
export function defeatForCost(state: GameState, instanceIds: string[]): { state: GameState; owed: PendingTrigger[] } {
  const doomed = new Set(instanceIds)
  const waiting = state.pendingTriggers ?? []
  let next = state
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const units = next.players[owner].units
    const dead = units.filter(u => doomed.has(u.instanceId))
    if (dead.length > 0) next = finishDefeats(next, owner, units.filter(u => !doomed.has(u.instanceId)), dead, false, [], true)
  }
  const owed = (next.pendingTriggers ?? []).filter(t => !waiting.some(w => w.id === t.id))
  return { state: { ...next, pendingTriggers: waiting.length > 0 ? waiting : undefined }, owed }
}

/** Defeat a unit outright — a targeted "defeat" (Thrawn), which bypasses Shields (those
 *  prevent damage, not defeat). No-op if the unit isn't in play. */
export function defeatUnit(state: GameState, instanceId: string): GameState {
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const target = state.players[owner].units.find(u => u.instanceId === instanceId)
    if (!target) continue
    if (protectedFromEnemyAbility(state, target, owner, state.resolvingSource?.controller, 'defeat')) return state
    return drainTriggers(finishDefeats(state, owner, state.players[owner].units.filter(u => u.instanceId !== instanceId), [target]))
  }
  return state
}

/**
 * The unit that may prevent damage headed for `targetId`, if any (The Mandalorian). Nothing
 * can prevent damage that's been made unpreventable (Gorian Shard's Corsair), and only the target's
 * OWN controller's units are asked — you can't shield an enemy.
 */
export function preventionOffer(state: GameState, targetId: string, source?: DamageSource): { preventerId: string; controller: PlayerId; costTargets?: string[]; costText?: string } | undefined {
  if (damageIsUnpreventable(state, source)) return undefined
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    const target = state.players[owner].units.find(u => u.instanceId === targetId)
    if (!target) continue
    for (const self of state.players[owner].units) {
      for (const id of abilityCardIds(state, self)) {
        const def = getCardDefinition(id)
        if (!def?.canPreventDamage?.(state, self, target)) continue
        const costTargets = def.preventionCostTargets?.(state, self, target)
        return {
          preventerId: self.instanceId,
          controller: owner,
          ...(costTargets ? { costTargets } : {}),
          ...(def.preventionCostText ? { costText: def.preventionCostText } : {}),
        }
      }
    }
    return undefined
  }
  return undefined
}

/**
 * Where damage headed for `instanceId` actually goes: a unit it is redirected to while that unit is in
 * play (Maul, for one attack), else the unit itself. Redirected damage is not redirected again.
 */
export function damageRecipient(state: GameState, instanceId: string): string {
  const to = (state.lastingEffects ?? []).find(e => e.redirectDamageTo && e.targetInstanceId === instanceId)?.redirectDamageTo
  const onBoard = (id: string) => state.players.player.units.some(u => u.instanceId === id) || state.players.opponent.units.some(u => u.instanceId === id)
  return to && onBoard(to) ? to : instanceId
}

/**
 * Deal `amount` damage to a single unit, wherever it is. A thin wrapper over
 * `applyUnitDamage` so abilities can deal damage outside the attack flow; honours
 * Shield tokens and fires `whenDefeated`. A no-op if the unit is not in play.
 *
 * If a prevention effect could stop this damage (The Mandalorian), the damage is NOT applied
 * here: it's deferred into a `mayPreventDamage` choice, which applies it if the offer is declined.
 * Combat damage skips that — `completeAttack` settles prevention at its own stage, before any
 * damage is calculated, so that first strike / Overwhelm / attack-end still see correct values.
 */
export function dealDamageToUnit(state: GameState, instanceId: string, amount: number, source?: DamageSource, followUp?: PendingChoice, boost = true): GameState {
  // Replacements that change where the damage goes (Maul) or how much it is (Ty Yorrick) settle first,
  // so a prevention is offered against the damage that would actually land.
  const recipient = amount > 0 ? damageRecipient(state, instanceId) : instanceId
  for (const owner of ['player', 'opponent'] as PlayerId[]) {
    if (!state.players[owner].units.some(u => u.instanceId === recipient)) continue
    const dealt = amount > 0 && boost ? amount + abilityDamageBonus(state, source ?? state.resolvingSource, owner) : amount
    const offer = dealt > 0 ? preventionOffer(state, recipient, source) : undefined
    if (offer) {
      return pushChoice(state, {
        kind: 'mayPreventDamage',
        id: `prevent-${recipient}-${state.instanceCounter}`,
        controller: offer.controller,
        preventerId: offer.preventerId,
        targetId: recipient,
        amount: dealt,
        source,
        followUp,
        ...(offer.costTargets ? { costTargets: offer.costTargets } : {}),
        ...(offer.costText ? { costText: offer.costText } : {}),
      })
    }
    return applyUnitDamage(state, owner, new Map([[recipient, dealt]]), false, {}, source)
  }
  return state
}

/**
 * Deal `rawAmount` indirect damage to `targetPlayer` (JTL): unpreventable damage THEY assign among
 * their own base and units, one point at a time, unless a card in play flips the assignment to the
 * dealer instead (Devastator). `source` is required — every printed instance of indirect damage
 * belongs to an identifiable card — and is what lets `indirectDamageBonus` (Hunting Aggressor) and
 * `indirectDamageAssignedByDealer` (Devastator) ask the dealer's own board.
 *
 * `then` is a follow-up read off what the distribution actually hit once the whole amount is spent
 * ("if a base is damaged this way", "exhaust each unit damaged this way") — see `IndirectDamageFollowUp`.
 */
export function dealIndirectDamage(state: GameState, targetPlayer: PlayerId, rawAmount: number, source: DamageSource, then?: IndirectDamageFollowUp): GameState {
  const amount = rawAmount + indirectDamageBonus(state, source, targetPlayer)
  if (amount <= 0) return state
  const assignedByDealer = indirectDamageAssignedByDealer(state, source, targetPlayer)
  const controller = assignedByDealer ? source.controller : targetPlayer
  const recorded = recordIndirectDamageDealt(state, source.controller)
  return pushChoice(recorded, {
    kind: 'distributeIndirectDamage',
    id: `indirect-${targetPlayer}-${state.instanceCounter}`,
    controller,
    targetPlayer,
    remaining: amount,
    total: amount,
    unitTargets: recorded.players[targetPlayer].units.map(u => u.instanceId),
    source: { ...source, unpreventable: true, indirect: true },
    ...(then ? { then } : {}),
  })
}
