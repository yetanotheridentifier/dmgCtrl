import { cardId, type SwuCard } from '../data/cards'
import { SET_PROGRESS, type SetGroup } from '../data/implementedCards'
import { cardIdentity, constructedRules, SEALED_RULES, type DeckRules } from '../deckgen/rules'
import { poolFor, SEALED_SET_CODES, SET_CODES, sweepPool } from './setPools'

/**
 * The formats the bench can build decks for: the sets each draws on, and the rules its decks follow.
 *
 * `sealed` builds each deck from one set (`buildCoverageDecks`). The others mix sets in a deck: `premier`
 * and `eternal` are constructed, and `chaos` is a sealed pool whose packs come from different sets.
 *
 * Suspended cards are not modelled: a suspension is temporary, and a suspended card still has to work.
 */
export const DECK_FORMATS = ['sealed', 'premier', 'eternal', 'chaos'] as const
export type DeckFormat = (typeof DECK_FORMATS)[number]

export interface FormatSpec {
  /** The sets whose cards the format draws on, in canonical order. */
  sets: readonly string[]
  rules: DeckRules
  /** Whether a card is legal: any printing of it in one of the format's sets makes every printing so. */
  isLegal: (card: SwuCard) => boolean
}

const inGroup = (group: SetGroup): string[] => SET_PROGRESS.filter(s => s.group === group).map(s => s.code)

/**
 * The out-of-cycle products Premier allows. Each product's own rule, which its group does not say: the
 * 2026 Twin Suns decks (TS26) are legal in Eternal and Twin Suns only.
 */
const PREMIER_OUT_OF_CYCLE = ['IC27', 'IBH']

function spec(codes: readonly string[], rules: (isLegal: FormatSpec['isLegal']) => DeckRules): FormatSpec {
  const sets = SET_CODES.filter(code => codes.includes(code))
  let legal: Set<string> | undefined
  const isLegal = (card: SwuCard): boolean => (legal ??= new Set(poolFor(sets).map(cardIdentity))).has(cardIdentity(card))
  return { sets, rules: rules(isLegal), isLegal }
}

export const FORMATS: Record<DeckFormat, FormatSpec> = {
  sealed: spec(SEALED_SET_CODES, () => SEALED_RULES),
  premier: spec([...inGroup('rotation'), ...PREMIER_OUT_OF_CYCLE], constructedRules),
  eternal: spec(SET_CODES, constructedRules),
  chaos: spec(SEALED_SET_CODES, () => SEALED_RULES),
}

/**
 * A format's cards, each once however many of its sets print it, under the id the engine implements. So a
 * deck built from it plays as built, and its copies are counted by card. A reprint without ability text has
 * no implemented id and takes its first set's. Also the card data a dropped game of the format replays with.
 */
export function formatPool(format: DeckFormat): SwuCard[] {
  const byIdentity = new Map<string, SwuCard>()
  for (const card of sweepPool(poolFor(FORMATS[format].sets))) {
    if (!byIdentity.has(cardIdentity(card))) byIdentity.set(cardIdentity(card), card)
  }
  return [...byIdentity.values()]
}

/** Printed cards, such as an opened pool's, as the rows a format's pool holds for them. */
export function asFormatCards(cards: SwuCard[], pool: SwuCard[]): SwuCard[] {
  const byIdentity = new Map(pool.map(c => [cardIdentity(c), c]))
  return cards.map(card => {
    const row = byIdentity.get(cardIdentity(card))
    if (!row) throw new Error(`asFormatCards: ${cardId(card.Set, card.Number)} is not in the format`)
    return row
  })
}
