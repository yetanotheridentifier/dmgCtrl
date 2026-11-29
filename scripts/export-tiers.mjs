// Export the leader ratings the tiers page (dmgctrl.app/tiers) draws, from the bench's matrix runs, to
// the committed snapshot src/tiers/tiers.json.
//
//   node scripts/export-tiers.mjs [log directory]
//
// The bench database (sealed/bench-results/bench.db) is local to the machine that ran the matrices, so
// the page cannot read it: it reads this snapshot, and refreshing the page means running this again and
// committing the result. Each set's runs are named by the logs the matrix runs wrote, one per suite:
// <dir>/greedy-<SET>-s1.log to -s4.log and <dir>/beam-reply-<SET>-s1.log, each carrying a `saved run`
// line. The directory defaults to sealed/bench-results/t1132.
//
// A leader's rate in a run is the average of its cells, the same reading as `leaderStrength` in
// sealed/src/bench/store.ts (copied here as SQL: this script runs under plain Node, which cannot load
// the bench's TypeScript). Names, subtitles, numbers and aspects come from the set snapshots the bench
// plays, sealed/src/test/fixtures/<set>Set.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The sets on the page, in release order. IC27 (2027) follows HMW. */
export const SETS = ['SOR', 'SHD', 'TWI', 'JTL', 'LOF', 'SEC', 'LAW', 'ASH', 'HMW', 'IC27']

/** The two AI models rated, each with the log prefix of its runs and the suites it was run over. */
export const MODELS = [
  { key: 'greedy', name: 'greedy', log: 'greedy', suites: 4 },
  { key: 'beamReply', name: 'beam-reply', log: 'beam-reply', suites: 1 },
]

/** The run id a matrix log saved its results under, or null. */
export function runIdOf(logText) {
  return /saved run\s*:\s*(\S+)/.exec(logText)?.[1] ?? null
}

/** Each leader's rate in one run, as a percentage: the mean of its cells. */
export function leaderRates(db, runId) {
  const rows = db.prepare(
    'SELECT leader_a AS leader, AVG(win_rate_a) AS rate FROM matchups WHERE run_id = ? GROUP BY leader_a',
  ).all(runId)
  return new Map(rows.map(r => [r.leader, 100 * r.rate]))
}

/**
 * The leader card a run's label names. A label is the card's Name, which for a double-sided leader
 * is "Front // Back"; some runs label those by the front alone, so that matches too.
 */
export function matchLeader(label, leaders) {
  const front = s => s.split(' // ')[0]
  return leaders.find(c => c.Name === label) ?? leaders.find(c => front(c.Name) === front(label))
}

const round2 = x => Math.round(x * 100) / 100

/**
 * The snapshot, from each set's leader cards and, per model, its runs' rates. Throws on a rated
 * leader with no card and on a leader missing from any run, so a partial run cannot be published.
 */
export function buildSnapshot(sets) {
  const leaders = []
  const runs = {}
  for (const s of sets) {
    runs[s.set] = Object.fromEntries(MODELS.map(m => [m.key, s[m.key].map(r => r.run)]))
    const rated = new Map()
    for (const m of MODELS) {
      for (const { run, rates } of s[m.key]) {
        for (const label of rates.keys()) {
          const card = matchLeader(label, s.leaders)
          if (!card) throw new Error(`${s.set} ${run}: no leader card for "${label}"`)
          rated.set(card, label)
        }
      }
    }
    for (const [card, label] of [...rated].sort((a, b) => a[0].Number.localeCompare(b[0].Number))) {
      const row = {
        set: s.set, number: card.Number, name: card.Name.split(' // ')[0], subtitle: card.Subtitle ?? '',
        aspects: card.Aspects ?? [],
      }
      for (const m of MODELS) {
        row[m.key] = s[m.key].map(({ run, rates }) => {
          const rate = rates.get(label) ?? [...rates].find(([l]) => matchLeader(l, [card]))?.[1]
          if (rate === undefined) throw new Error(`${s.set} ${run}: no rating for ${card.Name}`)
          return round2(rate)
        })
      }
      leaders.push(row)
    }
  }
  const models = MODELS.map(m => ({ key: m.key, name: m.name, suites: sets.length ? sets[0][m.key].length : m.suites }))
  return { sets: sets.map(s => s.set), models, runs, leaders }
}

async function main() {
  const { DatabaseSync } = await import('node:sqlite')
  const logDir = resolve(process.argv[2] ?? join(ROOT, 'sealed/bench-results/t1132'))
  const db = new DatabaseSync(join(ROOT, 'sealed/bench-results/bench.db'), { readOnly: true })
  const sets = SETS.map(set => {
    const cards = JSON.parse(readFileSync(join(ROOT, `sealed/src/test/fixtures/${set.toLowerCase()}Set.json`), 'utf8'))
    const entry = { set, leaders: cards.filter(c => c.Type === 'Leader') }
    for (const m of MODELS) {
      entry[m.key] = Array.from({ length: m.suites }, (_, k) => {
        const log = join(logDir, `${m.log}-${set}-s${k + 1}.log`)
        if (!existsSync(log)) throw new Error(`missing ${log}`)
        const run = runIdOf(readFileSync(log, 'utf8'))
        if (!run) throw new Error(`no saved run in ${log}`)
        return { run, rates: leaderRates(db, run) }
      })
    }
    return entry
  })
  const snapshot = buildSnapshot(sets)
  const out = join(ROOT, 'src/tiers/tiers.json')
  writeFileSync(out, JSON.stringify(snapshot, null, 1) + '\n')
  console.log(`export-tiers: ${snapshot.leaders.length} leaders over ${sets.length} sets -> ${out}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
