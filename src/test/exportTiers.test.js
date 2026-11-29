// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { SETS, buildSnapshot, leaderRates, matchLeader, runIdOf } from '../../scripts/export-tiers.mjs'

const card = (Number, Name, Subtitle, Aspects) => ({ Set: 'SOR', Number, Name, Subtitle, Aspects, Type: 'Leader' })

describe('export-tiers', () => {
  it('lists the ten sets in release order', () => {
    expect(SETS).toEqual(['SOR', 'SHD', 'TWI', 'JTL', 'LOF', 'SEC', 'LAW', 'ASH', 'HMW', 'IC27'])
  })

  it('reads the run id from a matrix log', () => {
    const log = 'stuff\n  saved run             : matrix-2026-11-17T18:26:18.743Z-bb1900cd  ->  bench-results/bench.db\n'
    expect(runIdOf(log)).toBe('matrix-2026-11-17T18:26:18.743Z-bb1900cd')
    expect(runIdOf('no run here')).toBeNull()
  })

  it("averages a leader's cells, the way the bench's leaderStrength does", () => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE matchups (run_id TEXT, leader_a TEXT, win_rate_a REAL)')
    const add = db.prepare('INSERT INTO matchups VALUES (?, ?, ?)')
    add.run('r1', 'Leia Organa', 0.6)
    add.run('r1', 'Leia Organa', 0.8)
    add.run('r1', 'IG-88', 0.25)
    add.run('r2', 'IG-88', 0.9)
    expect(Object.fromEntries(leaderRates(db, 'r1'))).toEqual({ 'Leia Organa': 70, 'IG-88': 25 })
  })

  it('matches a label on the full name, or on the name before a double-sided title', () => {
    const leaders = [
      card('007', 'Grand Moff Tarkin // The Death Star', 'Oversector Governor', ['Command', 'Villainy']),
      card('001', 'Chancellor Palpatine // Darth Sidious', 'Playing Both Sides', ['Cunning', 'Heroism']),
      card('009', 'Leia Organa', 'Alliance General', ['Command', 'Heroism']),
    ]
    expect(matchLeader('Leia Organa', leaders).Number).toBe('009')
    expect(matchLeader('Grand Moff Tarkin // The Death Star', leaders).Number).toBe('007')
    expect(matchLeader('Chancellor Palpatine', leaders).Number).toBe('001')
    expect(matchLeader('Han Solo', leaders)).toBeUndefined()
  })

  it('builds one row per leader with each suite in order, and the runs it came from', () => {
    const leaders = [card('009', 'Leia Organa', 'Alliance General', ['Command', 'Heroism'])]
    const rates = (x) => new Map([['Leia Organa', x]])
    const snap = buildSnapshot([{
      set: 'SOR', leaders,
      greedy: [{ run: 'g1', rates: rates(70) }, { run: 'g2', rates: rates(60.123) }],
      beamReply: [{ run: 'b1', rates: rates(55) }],
    }])
    expect(snap.sets).toEqual(['SOR'])
    expect(snap.models).toEqual([{ key: 'greedy', name: 'greedy', suites: 2 }, { key: 'beamReply', name: 'beam-reply', suites: 1 }])
    expect(snap.runs).toEqual({ SOR: { greedy: ['g1', 'g2'], beamReply: ['b1'] } })
    expect(snap.leaders).toEqual([{
      set: 'SOR', number: '009', name: 'Leia Organa', subtitle: 'Alliance General',
      aspects: ['Command', 'Heroism'], greedy: [70, 60.12], beamReply: [55],
    }])
  })

  it('refuses a rated leader it cannot find, and a leader missing from a suite', () => {
    const leaders = [card('009', 'Leia Organa', 'Alliance General', ['Command', 'Heroism'])]
    expect(() => buildSnapshot([{
      set: 'SOR', leaders,
      greedy: [{ run: 'g1', rates: new Map([['Leia Organa', 70], ['Nobody', 50]]) }],
      beamReply: [{ run: 'b1', rates: new Map([['Leia Organa', 55]]) }],
    }])).toThrow(/Nobody/)
    expect(() => buildSnapshot([{
      set: 'SOR', leaders,
      greedy: [{ run: 'g1', rates: new Map([['Leia Organa', 70]]) }],
      beamReply: [{ run: 'b1', rates: new Map() }],
    }])).toThrow(/Leia Organa/)
  })
})
