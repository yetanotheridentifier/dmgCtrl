import type { SwuCard } from '../data/cards'
import type { ParsedDeck } from '../utils/parseProtectThePod'
import { minimumDeckSize } from '../utils/parseProtectThePod'
import { alternativeAspects } from '../engine/cardDb'

/**
 * The deck-construction rules for the coverage/representative deck generator (#408), encoded as a
 * checkable report. Two kinds of rule:
 *
 * - **Legality** (hard): exactly the base's deck size (30 unless the base changes it), at most 3
 *   copies of a card, and every aspect icon on every card paid by the leader + base so nothing takes
 *   an aspect penalty.
 * - **Realism shape** (targets): a sane curve, type caps, a pack-like rarity mix, and (for a leader
 *   with an alignment) 40-50% of the deck carrying that alignment. These make decks playable rather
 *   than random piles.
 *
 * The generator builds decks to satisfy this; the coverage sweep relies on it to explain any deck it
 * could not build cleanly. Thresholds come from the format and the observed pack distribution.
 *
 * Both kinds hold for a **whole-set** deck (the coverage sweep's). A deck built from an opened pool is
 * held to its size alone: the shape is what it aims for, and an off-aspect card is a splash.
 *
 * The constants here are the sealed rules. A {@link DeckRules} bundles what differs between sealed and
 * constructed: {@link SEALED_RULES}, the default throughout, and {@link constructedRules}.
 */

export const ALIGNMENTS = ['Heroism', 'Villainy']
export const DECK_SIZE = 30
export const MAX_COPIES = 3
/**
 * Copies of one card a sealed pool realistically yields, by rarity, for a **whole-set** deck (the
 * coverage sweep's). A deck built from an opened pool plays the copies it opened instead.
 *
 * **Not a rule of the game.** The 3-copy cap is a constructed-format rule and does not apply in
 * sealed: you may play every copy you opened, five included. What limits you is how unlikely a
 * duplicate is, and that is entirely a function of rarity. A six-pack pool yields roughly 0-3
 * Legendaries in total and essentially never two of the same, a duplicate Rare only a few percent of
 * the time, and 2 or at a push 3 of a given Common. Without it a whole-set deck could take three
 * copies of a Legendary.
 */
export const MAX_COPIES_BY_RARITY: Record<string, number> = {
  Common: 3,
  Uncommon: 2,
  Rare: 1,
  Legendary: 1,
  Special: 1,
}

/**
 * Chance that a card already in a **whole-set** deck gets **another** copy, by rarity. A deck built
 * from an opened pool makes no roll: its duplicates are whatever came out of the packs.
 *
 * Rolled per extra copy, so the copies of a card follow a geometric distribution: a Common is
 * doubled 40% of the time and tripled 16%, a Rare doubled 3% of the time, and a Legendary
 * essentially never. That is the shape of opening packs, where a duplicate is a draw rather than a
 * deckbuilding decision, and it governs copy counts; {@link MAX_COPIES_BY_RARITY} is the backstop.
 */
export const DUPLICATE_CHANCE: Record<string, number> = {
  Common: 0.40,
  Uncommon: 0.10,
  Rare: 0.03,
  Legendary: 0.0001,
  Special: 0.0001,
}
export const CHEAP_COST_MAX = 2
export const CHEAP_UNITS = { min: 6, max: 10 }
export const BOMB_COST_MIN = 7
export const BOMB_UNITS = { min: 2, max: 3 }
export const MAX_UPGRADES = 5
export const MAX_EVENTS = 6
export const RARITY_MIX = {
  Common: { min: 15, max: 20 },
  Uncommon: { min: 5, max: 10 },
  Rare: { min: 0, max: 5 },
  Legendary: { min: 0, max: 3 },
  Special: { min: 0, max: 3 },
}
export const ALIGNMENT_FRACTION = { min: 0.4, max: 0.5 }

export function isAlignment(aspect: string): boolean {
  return ALIGNMENTS.includes(aspect)
}

/**
 * The aspects a card would take a penalty for: each icon on it needs one icon from the leader or the
 * base, so a card showing two Command needs two between them. Empty when the card is penalty-free.
 *
 * A card with another way to be played (Smuggle, Piloting) is penalty-free when any one of its ways
 * is paid, since that way can be played without the penalty. When none is, the printed aspects are
 * the ones named.
 */
export function unpaidAspects(card: SwuCard, leader: SwuCard, base: SwuCard): string[] {
  return [...new Set(unpaidIcons(card, leader, base))]
}

/**
 * The icons a card would take a penalty for, one entry per missing icon: a card showing two Command
 * with one paid lists Command once, and with none paid, twice. Each costs 2 more to play.
 */
export function unpaidIcons(card: SwuCard, leader: SwuCard, base: SwuCard): string[] {
  const unpaidFor = (aspects: string[]): string[] => {
    const supply = new Map<string, number>()
    for (const a of [...(leader.Aspects ?? []), ...(base.Aspects ?? [])]) supply.set(a, (supply.get(a) ?? 0) + 1)
    const unpaid: string[] = []
    for (const a of aspects) {
      const left = supply.get(a) ?? 0
      if (left > 0) supply.set(a, left - 1)
      else unpaid.push(a)
    }
    return unpaid
  }
  const printed = unpaidFor(card.Aspects ?? [])
  if (printed.length === 0) return printed
  return alternativeAspects(card).some(aspects => unpaidFor(aspects).length === 0) ? [] : printed
}

/**
 * Plays a pool deck wants on its first turn, counted at the cost as played (see `isTurnOnePlay`). Fewer
 * than the minimum vetoes a leader and base pairing; up to the maximum is what the fill aims for.
 */
export const TURN_ONE_PLAYS = { min: 6, max: 9 }
/** Removal a pool deck aims for, exhaust counting for less. A guideline the fill leans toward, never a veto. */
export const REMOVAL_PLAYS = { min: 3, max: 6 }
/** Off-aspect cards a pool deck takes on purpose. The fill for a thin pool is not counted, and not capped. */
export const MAX_SPLASHES = 2

/**
 * Chance that a **whole-set** deck is built on a rare base, where its set prints any: a rare a pool has
 * to open. A deck built from an opened pool uses a rare base only when the pool opened it.
 */
export const RARE_BASE_CHANCE = 1 / 25

/** A base with 30 HP and no ability: one differs from another of its aspect only in name. */
const isGenericBase = (base: SwuCard): boolean => Number(base.HP) === 30 && !base.FrontText

/**
 * A base a pool has to open: one neither Common nor generic. A generic base is on the table whatever its
 * printed rarity: IC27 prints its own as Special and puts no base in its packs, so players proxy them.
 */
export function isRareBase(base: SwuCard): boolean {
  return (base.Rarity ?? 'Common') !== 'Common' && !isGenericBase(base)
}

type Range = { min: number; max: number }

/** The shape rules for one deck, sized to its base. */
export interface DeckShape {
  size: number
  cheapUnits: Range
  bombUnits: Range
  maxEvents: number
  maxUpgrades: number
  rarity: Record<string, Range>
  /** Scale a count tuned for {@link DECK_SIZE} to this deck's size. */
  scale: (n: number) => number
}

/**
 * The rules above are tuned for a 30-card deck, so a base that changes the size scales them with it:
 * a 40-card Data Vault deck has room for more cheap units and more rares, and a 25-card Thermal
 * Oscillator deck less. A scaled range rounds outward (minimum down, maximum up), since a pool that
 * fills a 30-card shape exactly need not fill a scaled one to the card. A rare base also took a rare
 * slot in the pool, so it leaves one rare fewer for the deck.
 *
 * A base repeating the leader's colour makes a one-colour deck, which draws its big units from one
 * colour's pool, and one colour may not print two it can play (SOR's Aggression and Cunning print one
 * each). It needs one fewer. A random deck never repeats the colour, so this only reaches a pairing
 * chosen for its doubled cards.
 */
export function deckShape(base: SwuCard, leader: SwuCard): DeckShape {
  const size = minimumDeckSize(`${base.Set}_${base.Number}`)
  const ratio = size / DECK_SIZE
  const scale = (n: number) => Math.round(n * ratio)
  const range = (r: Range): Range => ({ min: Math.floor(r.min * ratio), max: Math.ceil(r.max * ratio) })
  const rarity: Record<string, Range> = Object.fromEntries(Object.entries(RARITY_MIX).map(([name, r]) => [name, range(r)]))
  if (isRareBase(base)) rarity.Rare = { ...rarity.Rare, max: Math.max(0, rarity.Rare.max - 1) }
  const bombUnits = range(BOMB_UNITS)
  const oneColour = (base.Aspects ?? []).some(a => (leader.Aspects ?? []).includes(a))
  if (oneColour) bombUnits.min = Math.max(1, bombUnits.min - 1)
  return {
    size,
    cheapUnits: range(CHEAP_UNITS),
    bombUnits,
    maxEvents: Math.ceil(MAX_EVENTS * ratio),
    maxUpgrades: Math.ceil(MAX_UPGRADES * ratio),
    rarity,
    scale,
  }
}

/**
 * What makes two rows the same card: what it is, its name and its subtitle, which is how the game counts
 * copies. A card printed in several sets has an id in each, and `data/reprints.ts` joins only the
 * printings the engine has to (those with ability text), so a copy limit read from ids or from that table
 * would miss every vanilla reprint. Units, events and upgrades are not told apart, because a source lists
 * one printing of Snapshot Reflexes as an event.
 */
export function cardIdentity(card: SwuCard): string {
  const kind = card.Type === 'Leader' || card.Type === 'Base' ? card.Type : ''
  return [kind, card.Name, card.Subtitle ?? ''].join('|').toLowerCase()
}

/** Copies of a card a deck may hold: {@link MAX_COPIES}, or what the card says (Swarming Vulture Droid, 15). */
export function copyLimit(card: SwuCard): number {
  const printed = /A deck can have up to (\d+) copies of this card/i.exec(card.FrontText ?? '')
  return printed ? Number(printed[1]) : MAX_COPIES
}

/** A target the build aims for, drawn per deck from `base - spread` to `base + spread`. */
export interface Target {
  base: number
  spread: number
}

/** How a kind of deck is built and checked. */
export interface DeckRules {
  shape: (base: SwuCard, leader: SwuCard) => DeckShape
  /**
   * What the build aims for at the format's usual size, scaled with the shape for a base that changes it.
   * Mid-cost units fill the remainder.
   *
   * Ranges rather than numbers, because a fixed target is a quota every deck hits exactly: the score's
   * bonus for being under target is far larger than the jitter meant to vary it. Each range stays inside
   * the shape's own, so a deck built to any point in it still passes `deckReport`.
   */
  targets: { cheapUnits: Target; bombUnits: Target; events: Target; upgrades: Target }
  /** Cards of the leader's alignment to aim for, and the fraction they must fall in. Absent: any split. */
  alignment?: { target: number; fraction: Range }
  /** The most copies the generator takes of a card, at or under {@link copyLimit}. */
  mostCopies: (card: SwuCard) => number
  /** Chance that a card already in the deck gets another copy, rolled per copy. */
  duplicateChance: (card: SwuCard) => number
  /** Whether the format allows the card. Absent: the pool the deck is built from is the limit. */
  isLegal?: (card: SwuCard) => boolean
}

export const SEALED_RULES: DeckRules = {
  shape: deckShape,
  targets: {
    cheapUnits: { base: 8, spread: 1 }, // 7-9, inside CHEAP_UNITS 6-10
    bombUnits: { base: 3, spread: 0 }, // BOMB_UNITS allows only 2-3, and 2 reads as light
    events: { base: 4, spread: 1 }, // 3-5, under MAX_EVENTS 6
    upgrades: { base: 3, spread: 1 }, // 2-4, under MAX_UPGRADES 5
  },
  // The score tolerates the target + 2 before it pushes back, so a target of 14 admits 16 of 30, which
  // is 0.53 and outside the fraction.
  alignment: { target: 13, fraction: ALIGNMENT_FRACTION },
  mostCopies: card => MAX_COPIES_BY_RARITY[card.Rarity ?? 'Common'] ?? MAX_COPIES,
  duplicateChance: card => DUPLICATE_CHANCE[card.Rarity ?? 'Common'] ?? 0,
}

export const CONSTRUCTED_DECK_SIZE = 50
/** The curve and type limits of a 50-card constructed deck. Judgements about a playable deck, not rules of the game. */
const CONSTRUCTED_SHAPE = { cheapUnits: { min: 10, max: 22 }, bombUnits: { min: 0, max: 6 }, events: 18, upgrades: 10 }

/**
 * Constructed (Premier, Eternal): 50 cards, moved by the base as a sealed deck's 30 are. Nothing was
 * opened, so rarity limits nothing, a card worth playing is played in several copies, and the leader's
 * alignment sets no split. Cards are still paid for by the leader and base: an off-aspect card is legal,
 * but the generator does not build one in, and the report names it.
 */
export function constructedRules(isLegal: (card: SwuCard) => boolean): DeckRules {
  return {
    shape: base => {
      const size = minimumDeckSize(`${base.Set}_${base.Number}`) - DECK_SIZE + CONSTRUCTED_DECK_SIZE
      const ratio = size / CONSTRUCTED_DECK_SIZE
      const range = (r: Range): Range => ({ min: Math.floor(r.min * ratio), max: Math.ceil(r.max * ratio) })
      return {
        size,
        cheapUnits: range(CONSTRUCTED_SHAPE.cheapUnits),
        bombUnits: range(CONSTRUCTED_SHAPE.bombUnits),
        maxEvents: Math.ceil(CONSTRUCTED_SHAPE.events * ratio),
        maxUpgrades: Math.ceil(CONSTRUCTED_SHAPE.upgrades * ratio),
        rarity: {},
        scale: n => Math.round(n * ratio),
      }
    },
    targets: {
      cheapUnits: { base: 15, spread: 3 },
      bombUnits: { base: 3, spread: 1 },
      events: { base: 11, spread: 4 },
      upgrades: { base: 4, spread: 2 },
    },
    mostCopies: copyLimit,
    duplicateChance: () => 0.75,
    isLegal,
  }
}

export interface DeckReport {
  ok: boolean
  size: number
  violations: string[]
  /** Copies in the deck taking an aspect penalty: a violation for a whole-set deck, a splash for a pool deck. */
  offAspect: number
  counts: { units: number; events: number; upgrades: number; cheapUnits: number; bombUnits: number }
  rarity: Record<string, number>
  alignmentFraction: number
}

const cost = (card: SwuCard): number => Number(card.Cost ?? 0)

/** Flatten a deck's `{ id, count }` entries into resolved cards (with multiplicity). */
function expand(deck: ParsedDeck, byId: Map<string, SwuCard>): SwuCard[] {
  const out: SwuCard[] = []
  for (const entry of deck.cards) {
    const card = byId.get(entry.id)
    if (!card) throw new Error(`deckReport: no card data for ${entry.id}`)
    for (let i = 0; i < entry.count; i++) out.push(card)
  }
  return out
}

/**
 * Check a deck against every rule, returning a report whose `violations` is empty iff it is valid.
 *
 * A deck built from an opened pool (`fromPool`) is held to legality alone, its size: the shape rules
 * are what the generator aims for, not what a pool can always give, and an off-aspect card is a splash
 * that pays its penalty, counted in `offAspect` rather than broken. Copies are limited by what was
 * opened, which in sealed may be more than three.
 *
 * Copies are counted by card, not by id, so two printings of one card share its limit.
 */
export function deckReport(deck: ParsedDeck, byId: Map<string, SwuCard>, opts: { fromPool?: boolean; rules?: DeckRules } = {}): DeckReport {
  const rules = opts.rules ?? SEALED_RULES
  const leader = byId.get(deck.leader)
  const base = byId.get(deck.base)
  if (!leader || !base) throw new Error('deckReport: missing leader/base card data')
  const cards = expand(deck, byId)
  const shape = rules.shape(base, leader)
  const leaderAlignment = (leader.Aspects ?? []).find(isAlignment)

  const counts = {
    units: cards.filter(c => c.Type === 'Unit').length,
    events: cards.filter(c => c.Type === 'Event').length,
    upgrades: cards.filter(c => c.Type === 'Upgrade').length,
    cheapUnits: cards.filter(c => c.Type === 'Unit' && cost(c) <= CHEAP_COST_MAX).length,
    bombUnits: cards.filter(c => c.Type === 'Unit' && cost(c) >= BOMB_COST_MIN).length,
  }
  const rarity: Record<string, number> = {}
  for (const c of cards) rarity[c.Rarity ?? 'Unknown'] = (rarity[c.Rarity ?? 'Unknown'] ?? 0) + 1

  const alignmentCards = leaderAlignment ? cards.filter(c => (c.Aspects ?? []).includes(leaderAlignment)).length : 0
  const alignmentFraction = cards.length ? alignmentCards / cards.length : 0

  const violations: string[] = []
  const inRange = (n: number, r: { min: number; max: number }) => n >= r.min && n <= r.max

  const offCards = cards.filter(c => unpaidAspects(c, leader, base).length > 0)
  const report = () => ({ ok: violations.length === 0, size: cards.length, violations, offAspect: offCards.length, counts, rarity, alignmentFraction })

  if (cards.length !== shape.size) violations.push(`size ${cards.length} != ${shape.size}`)
  if (opts.fromPool) return report()
  const copies = new Map<string, number>()
  for (const c of cards) copies.set(cardIdentity(c), (copies.get(cardIdentity(c)) ?? 0) + 1)
  for (const c of new Map(cards.map(c => [cardIdentity(c), c])).values()) {
    const count = copies.get(cardIdentity(c))!
    if (count > copyLimit(c)) violations.push(`${count} copies of ${c.Set}_${c.Number} (> ${copyLimit(c)})`)
  }
  for (const c of new Set([leader, base, ...cards])) {
    if (rules.isLegal && !rules.isLegal(c)) violations.push(`${c.Set}_${c.Number} is not legal in the format`)
  }
  if (offCards.length > 0) {
    const c = offCards[0]
    violations.push(`off-aspect card ${c.Set}_${c.Number} (${unpaidAspects(c, leader, base).join(',')})`)
  }
  const { cheapUnits, bombUnits, maxUpgrades, maxEvents } = shape
  if (!inRange(counts.cheapUnits, cheapUnits)) violations.push(`cheap units ${counts.cheapUnits} not in ${cheapUnits.min}-${cheapUnits.max} (curve)`)
  if (!inRange(counts.bombUnits, bombUnits)) violations.push(`bomb units ${counts.bombUnits} not in ${bombUnits.min}-${bombUnits.max} (curve)`)
  if (counts.upgrades > maxUpgrades) violations.push(`upgrades ${counts.upgrades} > ${maxUpgrades}`)
  if (counts.events > maxEvents) violations.push(`events ${counts.events} > ${maxEvents}`)
  for (const [name, r] of Object.entries(shape.rarity)) {
    if (!inRange(rarity[name] ?? 0, r)) violations.push(`${name.toLowerCase()} ${rarity[name] ?? 0} not in ${r.min}-${r.max}`)
  }
  const split = rules.alignment?.fraction
  if (leaderAlignment && split && !inRange(alignmentFraction, split)) {
    violations.push(`alignment fraction ${alignmentFraction.toFixed(2)} not in ${split.min}-${split.max}`)
  }

  return report()
}
