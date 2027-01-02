import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import config, { maxTestWorkers } from '../../vite.config'

const { scripts } = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { scripts: Record<string, string> }

/**
 * `check` runs the Vitest projects one after the other, so a project it does not name is a set of
 * tests the gate silently stops running.
 */
describe('the check gate', () => {
  const steps = scripts.check.split(' && ')

  it('runs every Vitest project, each as its own step', () => {
    const projects = (config.test?.projects ?? []).map(p => (p as { test: { name: string } }).test.name)
    expect(projects).toEqual(['sealed', 'sealed-bench'])
    const ran = steps.flatMap(step => {
      const script = step === 'npm test' ? scripts.test : scripts[step.replace('npm run ', '')]
      return script?.match(/--project (\S+)/)?.[1] ?? []
    })
    expect(ran).toEqual(projects)
  })

  it('type-checks and lints after the tests', () => {
    expect(steps.slice(-2)).toEqual(['tsc -b', 'npm run lint'])
  })
})

describe('the test worker cap', () => {
  it('stops at 8 on a machine with more threads', () => {
    expect(maxTestWorkers(16)).toBe(8)
  })

  it("leaves a 4-vCPU CI runner on Vitest's own default of one fewer than its threads", () => {
    expect(maxTestWorkers(4)).toBe(3)
  })

  it('never falls below one', () => {
    expect(maxTestWorkers(1)).toBe(1)
  })
})
