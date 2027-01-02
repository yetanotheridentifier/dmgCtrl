import hmwSet from '../test/fixtures/hmwSet.json'
import ashSet from '../test/fixtures/ashSet.json'
import lawSet from '../test/fixtures/lawSet.json'
import secSet from '../test/fixtures/secSet.json'
import lofSet from '../test/fixtures/lofSet.json'
import jtlSet from '../test/fixtures/jtlSet.json'
import twiSet from '../test/fixtures/twiSet.json'
import shdSet from '../test/fixtures/shdSet.json'
import sorSet from '../test/fixtures/sorSet.json'
import ts26Set from '../test/fixtures/ts26Set.json'
import ibhSet from '../test/fixtures/ibhSet.json'
import ic27Set from '../test/fixtures/ic27Set.json'
import { unpadded, withArt } from '../data/bundledSets'
import { cardId, fromSearchRow, fromSwuApiRow, isToken, SWUAPI_URL, type SwuApiCard, type SwuCard } from '../data/cards'
import { SET_PROGRESS } from '../data/implementedCards'
import { normalPrintings } from '../data/normalPrintings'
import { asCardId } from '../data/printings'
import { reprintCanonicalId } from '../data/reprints'

/**
 * The card pools the bench can draw on: one bundled fixture per set, and the rules for naming a list
 * of them. Fixtures are written by `--fixture` from the live card API and committed, so a run never
 * depends on the network and is reproducible from its seed and set list alone.
 *
 * The app ships the same files as its bundled sets (`data/bundledSets.ts`), loading each on demand
 * where the bench imports them all up front.
 */

/** Every set, in the order the setup panel lists them. This order is canonical for a multi-set pool. */
export const SET_CODES: readonly string[] = SET_PROGRESS.map(s => s.code)

const FIXTURES: Record<string, SwuCard[]> = {
  HMW: hmwSet as unknown as SwuCard[],
  ASH: ashSet as unknown as SwuCard[],
  LAW: lawSet as unknown as SwuCard[],
  SEC: secSet as unknown as SwuCard[],
  LOF: lofSet as unknown as SwuCard[],
  JTL: jtlSet as unknown as SwuCard[],
  TWI: twiSet as unknown as SwuCard[],
  SHD: shdSet as unknown as SwuCard[],
  SOR: sorSet as unknown as SwuCard[],
  IC27: ic27Set as unknown as SwuCard[],
  TS26: ts26Set as unknown as SwuCard[],
  IBH: ibhSet as unknown as SwuCard[],
}

/**
 * The fewest cards a set needs to be swept as sealed. A sealed deck is built from a pool opened from
 * one set, and a small product (TS26 at 84 cards, IBH at 51) cannot supply one: the generator cannot
 * fill a 30-card deck from it, and IBH built one of 3 cards. A count rather than a list, so a small
 * product released later is left out without anyone adding it, and a large one not designed for
 * sealed (IC27, about 192 cards once fully released) is swept anyway.
 */
export const SEALED_MIN_CARDS = 150

/** The sets a sealed sweep can draw on, in canonical order. */
export const SEALED_SET_CODES: readonly string[] = SET_CODES.filter(code => (FIXTURES[code]?.length ?? 0) >= SEALED_MIN_CARDS)

/** Where a set's fixture lives, relative to `sealed/`. */
export function fixtureFile(code: string): string {
  return `src/test/fixtures/${code.toLowerCase()}Set.json`
}

/**
 * Upper-case, expand `all`, drop repeats, and return the sets in canonical order. The order decides
 * which decks play first and so which games open on which seat, so a run should depend on which
 * sets were named rather than on how they were typed.
 */
export function resolveSetCodes(requested: readonly string[]): string[] {
  if (requested.length === 0) throw new Error('Name at least one set, e.g. LAW, LAW,SEC or all')
  const wanted = new Set<string>()
  for (const raw of requested) {
    const code = raw.trim().toUpperCase()
    if (code === 'ALL') {
      for (const c of SET_CODES) wanted.add(c)
    } else if (SET_CODES.includes(code)) {
      wanted.add(code)
    } else {
      throw new Error(`Unknown set: ${code} (known: ${SET_CODES.join(', ')}, or all)`)
    }
  }
  return SET_CODES.filter(c => wanted.has(c))
}

/**
 * `resolveSetCodes` for a sealed sweep: `all` means every sealed set, and a set too small for sealed is
 * refused when named rather than quietly dropped, since the caller asked for it.
 */
export function resolveSealedSets(requested: readonly string[]): string[] {
  const named = new Set(requested.map(r => r.trim().toUpperCase()))
  const codes = resolveSetCodes(requested)
  for (const code of codes) {
    if (named.has(code) && !SEALED_SET_CODES.includes(code)) {
      throw new Error(`${code} has ${FIXTURES[code]?.length ?? 0} cards, too few for sealed decks (needs ${SEALED_MIN_CARDS})`)
    }
  }
  return codes.filter(code => SEALED_SET_CODES.includes(code))
}

/** The named sets' cards, joined in canonical order. */
export function poolFor(codes: readonly string[]): SwuCard[] {
  return resolveSetCodes(codes).flatMap(code => {
    const cards = FIXTURES[code]
    if (!cards) throw new Error(`No fixture for ${code}: write one with --fixture ${code}`)
    return cards
  })
}

/**
 * The pool's cards under the ids the games play. A reprint's row is filed under the id the engine
 * implements, unless the pool also holds that card's own row, which wins: otherwise the data would
 * depend on which of the two sets happened to come last in the pool. This is also the card data a
 * fixture from a game played on this pool replays with.
 */
export function sweepPool(pool: SwuCard[]): SwuCard[] {
  const ids = new Set(pool.map(c => cardId(c.Set, c.Number)))
  return pool.flatMap(card => {
    const canonical = reprintCanonicalId(cardId(card.Set, card.Number))
    if (!canonical) return [card]
    return ids.has(canonical) ? [] : [asCardId(card, canonical)]
  })
}

/** The fields a fixture keeps, in the order it keeps them. Everything else the API returns (art, prices, ids) is dropped. */
const FIXTURE_FIELDS = [
  'Set', 'Number', 'Name', 'Subtitle', 'Type', 'Cost', 'Power', 'HP', 'Arenas', 'Aspects', 'Traits',
  'Keywords', 'Unique', 'FrontText', 'BackText', 'Rarity',
] as const

/**
 * Turn a set listing from `cards/search?q=set:` into fixture rows: unwrapped (see `fromSearchRow`),
 * Normal printings only, one row per card within a set (see `normalPrintings`), no tokens, and only the
 * fixture fields, in fixture order. A field the row does not carry is left out rather than defaulted.
 */
export function toFixture(rows: readonly object[]): SwuCard[] {
  return fixtureRows(rows).map(card => {
    const source = card as unknown as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const field of FIXTURE_FIELDS) {
      if (source[field] !== undefined) out[field] = source[field]
    }
    return out as unknown as SwuCard
  })
}

/**
 * A swu-db set listing with the cards it does not serve yet added from swuapi.com (`--fill-swuapi`),
 * for a set swu-db is slow to complete. **swu-db's rows are kept exactly as they are**: where the two
 * sources disagree on a card both serve (IC27's Captain Rex has two subtitles, its Eta-2 two HPs, and
 * swuapi gives bases no subtitle, which the world trait reads), swu-db stays the source of record, so
 * filling never changes a card that is already built. A card is matched by set and number, padded or not.
 */
export function fillFromSwuApi(listing: readonly SwuCard[], swuapi: readonly SwuCard[]): SwuCard[] {
  const key = (card: Pick<SwuCard, 'Set' | 'Number'>): string => cardId(card.Set, unpadded(card.Number))
  const served = new Set(listing.map(key))
  return [...listing, ...swuapi.filter(card => !served.has(key(card)))]
}

/**
 * Every printing of a set from swuapi.com, in swu-db's shape (`fromSwuApiRow`). **Paged by offset**,
 * up to the total the first page states: swuapi's cursor paging repeats and drops rows (619 rows
 * against a stated total of 568 for IC27, 21 known cards missing). Network failure is fatal and names the set.
 */
export async function fetchSwuApiSet(code: string, pageSize = 100): Promise<SwuCard[]> {
  const set = code.toUpperCase()
  const out: SwuCard[] = []
  let total = Infinity
  for (let offset = 0; offset < total; offset += pageSize) {
    const response = await fetch(`${SWUAPI_URL}/cards?set=${set}&variant=all&limit=${pageSize}&offset=${offset}`)
    if (!response.ok) throw new Error(`Set ${set} could not be fetched from swuapi.com (${response.status})`)
    const page = (await response.json()) as { cards?: SwuApiCard[]; pagination?: { total?: number } }
    const cards = page.cards ?? []
    out.push(...cards.map(fromSwuApiRow))
    total = page.pagination?.total ?? 0
    if (cards.length === 0) break
  }
  return out
}

/** The listing rows a fixture keeps, with every field the listing gave them. */
function fixtureRows(rows: readonly object[]): SwuCard[] {
  return normalPrintings(rows.map(fromSearchRow)).filter(card => !isToken(card))
}

/**
 * The ids of the rows a fixture keeps whose art the listing files somewhere other than where the app
 * looks for it. A fixture drops the art fields and the app, which ships the fixtures, names each
 * card's art from its set and number (`withArt` in `data/bundledSets.ts`). `--fixture` reports these,
 * since a card listed here would show no art when it is served from the bundled set.
 */
export function artOffRule(rows: readonly object[]): string[] {
  return fixtureRows(rows)
    .filter(card => {
      // What the app would name for the row as a fixture keeps it, which is without its art fields.
      const expected = withArt({ ...card, FrontArt: undefined, BackArt: undefined })
      return card.FrontArt !== expected.FrontArt || card.BackArt !== expected.BackArt
    })
    .map(card => cardId(card.Set, card.Number))
}
