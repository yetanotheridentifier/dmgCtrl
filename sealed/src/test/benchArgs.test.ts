import { describe, it, expect } from 'vitest'
import { parseArgs, solverNodesFor } from '../bench/main'
import { DEFAULT_LETHAL_LIMITS } from '../ai/lethal'
import { SEALED_SET_CODES } from '../bench/setPools'

/**
 * The lethal solver has two limits and only one of them could be addressed. `--depth` set the
 * depth; the node budget was fixed at `depth x 4000`, which is roughly 50x too small at depth 4:
 * at 4,000 and at 40,000 nodes a depth-4 search reports finding LESS lethal than a depth-2 one,
 * and only 200,000 makes it monotone. A budget that binds before the depth does turns
 * `--lethal --depth N` into a measurement of the rail wearing a depth's name.
 *
 * These are parse-level tests deliberately. A solver budget is only useful if a bad one fails
 * before the run starts rather than part way through a simulation, and the mapping from flags to
 * limits is the part that decides what was actually measured.
 *
 * They live in their own file rather than in `benchLethal.test.ts` because that file is in the
 * nightly `sealed-bench` project. A CLI contract should break on the push that breaks it.
 */
describe('bench argument parsing', () => {
  describe('the lethal solver node budget', () => {
    /**
     * The containment that makes this change safe to land: absent the flag, every number already
     * recorded has to stay reproducible. These are today's values, pinned so a later tidy of the
     * expression cannot move them silently.
     */
    it('keeps the depth-scaled default when the flag is absent', () => {
      expect(solverNodesFor(undefined, undefined)).toBeUndefined()
      expect(solverNodesFor(1, undefined)).toBe(4000)
      expect(solverNodesFor(2, undefined)).toBe(8000)
      expect(solverNodesFor(4, undefined)).toBe(16_000)
      expect(solverNodesFor(10, undefined)).toBe(40_000)
    })

    /**
     * `undefined` is not "no budget", it is "whatever the solver ships with", and `runLethal`
     * resolves it that way. Pinning the floor here says why the depth-scaled expression never
     * drops below 4,000: it is the shipped default, not an arbitrary minimum.
     */
    it('never scales below the shipped default', () => {
      expect(DEFAULT_LETHAL_LIMITS.nodes).toBe(4000)
      expect(solverNodesFor(0.5, undefined)).toBe(DEFAULT_LETHAL_LIMITS.nodes)
    })

    /** The whole point of the flag: an explicit budget wins outright, at any depth or none. */
    it('takes the flag over the depth-scaled default', () => {
      expect(solverNodesFor(4, 200_000)).toBe(200_000)
      expect(solverNodesFor(undefined, 200_000)).toBe(200_000)
      expect(solverNodesFor(6, 1000)).toBe(1000)
    })

    it('parses --solver-nodes onto the args', () => {
      expect(parseArgs(['--lethal', '--depth', '4', '--solver-nodes', '200000']).solverNodes).toBe(200_000)
      expect(parseArgs(['--lethal', '--solver-nodes', '200000']).solverNodes).toBe(200_000)
    })

    it('leaves the budget unset when the flag is absent', () => {
      expect(parseArgs(['--lethal', '--depth', '4']).solverNodes).toBeUndefined()
      expect(parseArgs(['--lethal']).solverNodes).toBeUndefined()
    })

    /**
     * A sizing run is long. A budget that is silently wrong is worse than one that refuses to
     * start, because the run still produces a plausible-looking table.
     */
    it.each([
      ['zero', '0'],
      ['negative', '-1'],
      ['fractional', '1.5'],
      ['not a number', 'lots'],
      ['missing', undefined],
    ])('rejects a %s budget at parse time', (_label, value) => {
      const argv = value === undefined ? ['--lethal', '--solver-nodes'] : ['--lethal', '--solver-nodes', value]
      expect(() => parseArgs(argv)).toThrow('--solver-nodes must be a positive integer')
    })

    /** The same rule, stated once: `--depth` and `--solver-nodes` reject the same shapes alike. */
    it.each(['0', '-1', '1.5', 'lots'])('rejects a bad --depth of %s the same way', value => {
      expect(() => parseArgs(['--lethal', '--depth', value])).toThrow('--depth must be a positive integer')
    })

    it('accepts the values a sizing pass actually needs', () => {
      expect(parseArgs(['--lethal', '--depth', '6', '--solver-nodes', '1000000']).depth).toBe(6)
      expect(parseArgs(['--lethal', '--depth', '6', '--solver-nodes', '1000000']).solverNodes).toBe(1_000_000)
    })
  })

  /**
   * How much corpus a sizing run plays.
   *
   * `--lethal` always played the whole coverage deck set, so its smallest possible run was 44 games
   * and ~3,000 decisions with the solver called ungated on every one of them. That is a fine size for
   * a result and a bad one for finding the budget at which the rail stops binding, which takes a run
   * per candidate budget per depth.
   *
   * Separate from `--decks`, which names WHICH deck population an A/B plays (mirror, coverage or
   * lockout) rather than how many. Two different questions that would otherwise share a flag.
   */
  describe('the lethal deck count', () => {
    it('parses --deck-count onto the args', () => {
      expect(parseArgs(['--lethal', '--deck-count', '2']).deckCount).toBe(2)
    })

    /** Undefined means the full coverage set, which is what every recorded `--lethal` run played. */
    it('leaves it unset when the flag is absent', () => {
      expect(parseArgs(['--lethal']).deckCount).toBeUndefined()
      expect(parseArgs(['--lethal', '--depth', '4']).deckCount).toBeUndefined()
    })

    it.each(['0', '-1', '1.5', 'lots'])('rejects a bad --deck-count of %s at parse time', value => {
      expect(() => parseArgs(['--lethal', '--deck-count', value])).toThrow('--deck-count must be a positive integer')
    })

    /** The names are one character apart, so this pins that they are still two independent settings. */
    it('does not collide with --decks', () => {
      const args = parseArgs(['--lethal', '--decks', 'coverage', '--deck-count', '3'])
      expect(args.decks).toBe('coverage')
      expect(args.deckCount).toBe(3)
    })

    /** The matchup deck set is a population any game run can name, not only `--matchups`. */
    it('accepts the matchup deck set', () => {
      expect(parseArgs(['--decks', 'matchup']).decks).toBe('matchup')
      expect(() => parseArgs(['--decks', 'wall'])).toThrow('--decks must be one of mirror, coverage, lockout, matchup, pool-built, pool-random')
    })

    /** A mode that would not read the population says so, rather than quietly playing its own. */
    it.each(['--matchups', '--matrix', '--sweep', '--cost', '--budget'])('refuses --decks with %s', mode => {
      expect(() => parseArgs([mode, '--decks', 'coverage'])).toThrow('--decks applies to the head-to-head')
    })
  })

  /**
   * Which sets the sweep draws its pool from. A flag rather than positionals, because the sweep's
   * positionals are already AI names. Resolved at parse time, so a mistyped set fails before any
   * decks are built rather than part way through a run.
   */
  describe('the sweep pool', () => {
    it('defaults to ASH, the pool every recorded sweep ran on', () => {
      expect(parseArgs(['--sweep']).poolSets).toEqual(['ASH'])
    })

    it('parses a comma-separated list into canonical order', () => {
      expect(parseArgs(['--sweep', '--set', 'sec,law']).poolSets).toEqual(['LAW', 'SEC'])
    })

    it('takes all as every set built for sealed', () => {
      expect(parseArgs(['--sweep', '--set', 'all']).poolSets).toEqual(SEALED_SET_CODES)
    })

    it('rejects a set too small for sealed at parse time', () => {
      expect(() => parseArgs(['--sweep', '--set', 'IBH'])).toThrow('IBH has 51 cards')
    })

    it('rejects an unknown set at parse time', () => {
      expect(() => parseArgs(['--sweep', '--set', 'LAW,XYZ'])).toThrow('Unknown set: XYZ')
    })

    it('rejects a missing list', () => {
      expect(() => parseArgs(['--sweep', '--set'])).toThrow('--set needs')
    })

    it('leaves the AI positional alone', () => {
      const args = parseArgs(['--sweep', '--set', 'LAW', 'greedy'])
      expect(args.aiA).toBe('greedy')
      expect(args.poolSets).toEqual(['LAW'])
    })

    it('takes a format, sealed when none is named', () => {
      expect(parseArgs(['--sweep']).format).toBe('sealed')
      expect(parseArgs(['--sweep', '--format', 'premier', 'greedy'])).toMatchObject({ format: 'premier', aiA: 'greedy' })
      expect(() => parseArgs(['--sweep', '--format', 'pauper'])).toThrow('--format must be one of')
      expect(() => parseArgs(['--matrix', '--format', 'premier'])).toThrow('--format applies to --sweep only')
    })

    it('refuses a set list with a format that names its own', () => {
      expect(() => parseArgs(['--sweep', '--format', 'premier', '--set', 'LAW'])).toThrow('names its own sets')
      expect(parseArgs(['--sweep', '--format', 'sealed', '--set', 'LAW']).poolSets).toEqual(['LAW'])
    })
  })

  /**
   * The matrix rates one set's leaders against each other, so it takes exactly one set. A mixed pool
   * would pair leaders with bases from other sets, which is not a deck anyone builds in sealed.
   */
  describe('the matrix set', () => {
    it('defaults to ASH, the set every recorded matrix ran on', () => {
      expect(parseArgs(['--matrix']).poolSets).toEqual(['ASH'])
    })

    it('takes one named set', () => {
      expect(parseArgs(['--matrix', '--set', 'hmw', 'beam-reply']).poolSets).toEqual(['HMW'])
    })

    it('refuses more than one set at parse time', () => {
      expect(() => parseArgs(['--matrix', '--set', 'HMW,ASH'])).toThrow('--matrix takes one set')
    })
  })

  describe('writing fixtures', () => {
    it('takes set codes positionally, as --triage does', () => {
      const args = parseArgs(['--fixture', 'law', 'sec'])
      expect(args.fixture).toBe(true)
      expect(args.sets).toEqual(['LAW', 'SEC'])
    })

    it('needs at least one set code', () => {
      expect(() => parseArgs(['--fixture'])).toThrow('--fixture needs at least one set code')
    })

    it('fills from swuapi.com only when asked, for --fixture or --triage', () => {
      expect(parseArgs(['--fixture', 'IC27']).fillSwuApi).toBe(false)
      expect(parseArgs(['--fixture', 'IC27', '--fill-swuapi']).fillSwuApi).toBe(true)
      expect(parseArgs(['--triage', 'IC27', '--fill-swuapi']).fillSwuApi).toBe(true)
    })

    it('refuses --fill-swuapi without a mode that fetches a set', () => {
      expect(() => parseArgs(['--fill-swuapi', 'greedy', 'random'])).toThrow('--fill-swuapi goes with --fixture or --triage')
    })
  })

  /**
   * `--rows` turns export files into training rows. Its positionals are file paths, which must
   * arrive as typed: a path upper-cased like a set code names a file that does not exist.
   */
  describe('transforming exported games into training rows', () => {
    it('takes the export files positionally, as typed, and where to write the rows', () => {
      const args = parseArgs(['--rows', 'Games/one.json', 'two.json', '--out', '/tmp/rows.jsonl'])
      expect(args.rows).toBe(true)
      expect(args.files).toEqual(['Games/one.json', 'two.json'])
      expect(args.out).toBe('/tmp/rows.jsonl')
      expect(args.legal).toBe(false)
    })

    it('carries the legal moves only when asked', () => {
      expect(parseArgs(['--rows', 'one.json', '--out', 'rows.jsonl', '--legal']).legal).toBe(true)
    })

    it('writes the whole state unless asked for the mover\'s view of it', () => {
      expect(parseArgs(['--rows', 'one.json', '--out', 'rows.jsonl']).view).toBe('full')
      expect(parseArgs(['--rows', 'one.json', '--out', 'rows.jsonl', '--view', 'full']).view).toBe('full')
      expect(parseArgs(['--rows', 'one.json', '--out', 'rows.jsonl', '--view', 'mover']).view).toBe('mover')
    })

    it('refuses a view it does not have', () => {
      expect(() => parseArgs(['--rows', 'one.json', '--out', 'rows.jsonl', '--view', 'opponent'])).toThrow('--view must be full or mover, got "opponent"')
      expect(() => parseArgs(['--rows', 'one.json', '--out', 'rows.jsonl', '--view'])).toThrow('--view must be full or mover')
    })

    it('needs at least one export file', () => {
      expect(() => parseArgs(['--rows', '--out', 'rows.jsonl'])).toThrow('--rows needs at least one export file')
    })

    it('needs somewhere to write the rows', () => {
      expect(() => parseArgs(['--rows', 'one.json'])).toThrow('--rows needs --out')
    })

    it('is not switched on by a run that does not ask for it', () => {
      expect(parseArgs(['beam-reply']).rows).toBe(false)
    })
  })

  /**
   * `--solver-nodes` is a new flag on a parser that rejects unknown ones, so this guards the
   * boring failure: a typo'd flag name silently becoming a positional AI name, which would run
   * the shipped bot under a candidate's name and report no difference.
   */
  it('still rejects an unknown flag', () => {
    expect(() => parseArgs(['--solver-node', '200000'])).toThrow('Unknown flag: --solver-node')
  })
})
