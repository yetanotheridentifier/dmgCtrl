import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import KillTeamGameScreen from '../components/killTeamGameScreen'
import { isUpdateHeld } from '../components/shared/updateHold'
import { useOrientation } from '../hooks/useOrientation'

vi.mock('../hooks/useOrientation')
const wakeLock = vi.hoisted(() => vi.fn())
vi.mock('../hooks/useWakeLock', () => ({ useWakeLock: wakeLock }))

const analytics = vi.hoisted(() => ({
  onKillTeamGameStarted: vi.fn().mockResolvedValue(undefined),
  onKillTeamGameEnded: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../services/analytics', () => analytics)

const settings = vi.hoisted(() => ({ killTeamTimerMinutes: 120, setKillTeamTimerMinutes: vi.fn() }))
vi.mock('../hooks/useUserSettings', () => ({ useUserSettings: () => settings }))

const timer = vi.hoisted(() => ({
  remaining: 7200, isRunning: false, isExpired: false,
  start: vi.fn(), reset: vi.fn(), stop: vi.fn(), resume: vi.fn(),
}))
vi.mock('../hooks/useTimer', () => ({ useTimer: () => timer }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useOrientation).mockReturnValue({ isPortrait: false, vmin: 0 })
  timer.remaining = 7200
  timer.isExpired = false
})

function show() {
  const user = userEvent.setup()
  const props = { onBack: vi.fn(), onHelp: vi.fn(), onSettings: vi.fn() }
  const { unmount } = render(<KillTeamGameScreen {...props} />)
  return { user, unmount, ...props }
}
type User = ReturnType<typeof userEvent.setup>

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const dialog = (name: string) => screen.getByRole('dialog', { name })
const value = (side: 'player' | 'opponent', key: string) => screen.getByTestId(`${side}-${key}`).textContent
const total = (side: 'player' | 'opponent') => screen.getByTestId(`${side}-score`).textContent

async function startTurningPoint(user: User, n: number, first: 'You' | 'Opponent') {
  await user.click(button(n === 1 ? 'Start game' : /^Next\s+turning point/))
  await user.click(within(dialog(`Turning point ${n}`)).getByRole('button', { name: new RegExp(`^${first}`) }))
}

async function start(first: 'You' | 'Opponent' = 'You') {
  const r = show()
  await startTurningPoint(r.user, 1, first)
  return r
}

async function add(user: User, whose: 'your' | "opponent's", what: string, times = 1) {
  for (let i = 0; i < times; i++) await user.click(button(`Add 1 to ${whose} ${what}`))
}

async function endGame(user: User) {
  for (const n of [2, 3, 4]) await startTurningPoint(user, n, 'You')
  await user.click(button(/^End game/))
}

const pick = (user: User, who: 'Your' | "Opponent's", op: string) =>
  user.click(within(screen.getByRole('group', { name: `${who} primary op` })).getByRole('button', { name: op }))

describe('KillTeamGameScreen: before the game', () => {
  it('shows both players on 0 VP and 2 CP, with the scores locked', () => {
    show()
    for (const side of ['player', 'opponent'] as const) {
      expect(['crit', 'tac', 'kill', 'cp'].map(k => value(side, k))).toEqual(['0', '0', '0', '2'])
      expect(total(side)).toBe('0')
    }
    expect(button('Add 1 to your Crit Op')).toBeDisabled()
  })

  it('keeps the screen on', () => {
    show()
    expect(wakeLock).toHaveBeenCalledWith(true)
  })

  it('Start game asks who has initiative, and nothing starts until it is answered', async () => {
    const { user } = show()
    await user.click(button('Start game'))
    expect(dialog('Turning point 1')).toHaveTextContent('Who has initiative?')
    expect(timer.start).not.toHaveBeenCalled()
    await user.click(within(dialog('Turning point 1')).getByRole('button', { name: 'Close' }))
    expect(button('Start game')).toBeInTheDocument()
  })

  it('the game length can be set, and is remembered', async () => {
    const { user } = show()
    await user.click(screen.getByTestId('round-timer-btn'))
    await user.click(within(dialog('Turning point and timer')).getByRole('button', { name: 'Decrease game length' }))
    expect(settings.setKillTeamTimerMinutes).toHaveBeenCalledWith(115)
  })
})

describe('KillTeamGameScreen: turning points', () => {
  it('starting the game starts the timer, gives each player 1 CP and reports it', async () => {
    await start('Opponent')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('centre-panel')).toHaveTextContent('Turning point 1 of 4')
    expect([value('player', 'cp'), value('opponent', 'cp')]).toEqual(['3', '3'])
    expect(timer.start).toHaveBeenCalledOnce()
    expect(analytics.onKillTeamGameStarted).toHaveBeenCalledOnce()
  })

  it('marks the player with initiative FIRST', async () => {
    const { user } = await start('Opponent')
    expect(screen.getByTestId('opponent-score-tile')).toHaveTextContent('FIRST')
    expect(screen.getByTestId('player-score-tile')).not.toHaveTextContent('FIRST')
    await startTurningPoint(user, 2, 'You')
    expect(screen.getByTestId('player-score-tile')).toHaveTextContent('FIRST')
  })

  it('from turning point 2 the player without initiative gains 2 CP, and the choice says so', async () => {
    const { user } = await start()
    await user.click(button(/^Next\s+turning point/))
    const you = within(dialog('Turning point 2')).getByRole('button', { name: /^You/ })
    expect(you).toHaveTextContent('You +1 CP, opponent +2 CP')
    await user.click(you)
    expect([value('player', 'cp'), value('opponent', 'cp')]).toEqual(['4', '5'])
  })

  it('after turning point 4 the next step is the end of the game', async () => {
    const { user } = await start()
    for (const n of [2, 3, 4]) await startTurningPoint(user, n, 'You')
    expect(screen.queryByRole('button', { name: /^Next\s+turning point/ })).not.toBeInTheDocument()
    expect(button(/^End game/)).toBeInTheDocument()
  })
})

describe('KillTeamGameScreen: scoring', () => {
  it('each op and CP has its own −/+ for each player, and the total adds up the ops', async () => {
    const { user } = await start()
    await add(user, 'your', 'Crit Op', 2)
    await add(user, 'your', 'Tac Op')
    await add(user, 'your', 'CP')
    await add(user, "opponent's", 'Kill Op')
    expect([value('player', 'crit'), value('player', 'tac'), value('player', 'cp')]).toEqual(['2', '1', '4'])
    expect([total('player'), total('opponent')]).toEqual(['3', '1'])
    await user.click(button('Take 1 from your Crit Op'))
    expect(total('player')).toBe('2')
  })

  it('an op stops at 6 and at 0', async () => {
    const { user } = await start()
    expect(button('Take 1 from your Kill Op')).toBeDisabled()
    await add(user, 'your', 'Kill Op', 6)
    expect(button('Add 1 to your Kill Op')).toBeDisabled()
    expect(value('player', 'kill')).toBe('6')
  })
})

describe('KillTeamGameScreen: the end of the game', () => {
  it('asks for both primary ops before it can finish', async () => {
    const { user } = await start()
    await add(user, 'your', 'Crit Op', 3)
    await add(user, "opponent's", 'Tac Op', 4)
    await endGame(user)
    const sheet = dialog('End game')
    const finish = within(sheet).getByRole('button', { name: 'Finish game' })
    expect(finish).toBeDisabled()
    await pick(user, 'Your', 'Crit')
    expect(finish).toBeDisabled()
    await pick(user, "Opponent's", 'Kill')
    expect(finish).toBeEnabled()
    expect(sheet).toHaveTextContent('3 + 2 = 5 VP')
    expect(sheet).toHaveTextContent('4 + 0 = 4 VP')
  })

  it('finishing shows the result and where the points came from, stops the timer and locks the scores', async () => {
    const { user } = await start()
    await add(user, 'your', 'Crit Op', 3)
    await add(user, "opponent's", 'Tac Op', 4)
    await endGame(user)
    await pick(user, 'Your', 'Crit')
    await pick(user, "Opponent's", 'Kill')
    await user.click(button('Finish game'))
    expect(screen.getByTestId('result-banner')).toHaveTextContent('Game won')
    expect(screen.getByTestId('breakdown-player-primary')).toHaveTextContent('2')
    expect(screen.getByTestId('breakdown-player-total')).toHaveTextContent('5')
    expect(screen.getByTestId('breakdown-opponent-total')).toHaveTextContent('4')
    expect(timer.stop).toHaveBeenCalled()
    expect(button('Add 1 to your Crit Op')).toBeDisabled()
  })

  it('can end early, from More, for a game that runs out of time', async () => {
    const { user } = await start()
    await user.click(button('More: help and settings'))
    await user.click(within(dialog('More')).getByRole('button', { name: 'End game' }))
    expect(dialog('End game')).toBeInTheDocument()
  })

  it('More has no End game before the game starts', async () => {
    const { user } = show()
    await user.click(button('More: help and settings'))
    expect(within(dialog('More')).queryByRole('button', { name: 'End game' })).not.toBeInTheDocument()
  })

  it('Rematch goes back to before the game, and reports the one that ended', async () => {
    const { user } = await start()
    await endGame(user)
    await pick(user, 'Your', 'Crit')
    await pick(user, "Opponent's", 'Crit')
    await user.click(button('Finish game'))
    await user.click(button('Rematch'))
    expect(button('Start game')).toBeInTheDocument()
    expect(value('player', 'cp')).toBe('2')
    expect(timer.reset).toHaveBeenCalled()
    expect(analytics.onKillTeamGameEnded).toHaveBeenCalledOnce()
    expect(analytics.onKillTeamGameEnded).toHaveBeenCalledWith({
      turning_point: 4, player_score: 0, opponent_score: 0, result: 'draw', elapsed_seconds: 0, timer_expired: false,
    })
  })
})

describe('KillTeamGameScreen: log and undo', () => {
  const undo = async (user: User) => {
    await user.click(button('Log'))
    await user.click(button('Undo'))
  }

  it('logs each turning point with its initiative and CP, and each score under it', async () => {
    const { user } = await start()
    await startTurningPoint(user, 2, 'Opponent')
    await add(user, 'your', 'Crit Op')
    await user.click(button('Log'))
    expect(screen.getAllByTestId('log-round').map(r => r.textContent)).toEqual(['Turning point 2', 'Turning point 1'])
    expect(screen.getAllByTestId('log-detail')[0]).toHaveTextContent('Opponent has initiative. You +2 CP, opponent +1 CP')
    expect(screen.getByTestId('log-message')).toHaveTextContent('You: Crit Op +1 (1)')
  })

  it('undoing a score takes it back', async () => {
    const { user } = await start()
    await add(user, 'your', 'Crit Op')
    await undo(user)
    expect(total('player')).toBe('0')
  })

  it('undoing a turning point takes back its CP and initiative', async () => {
    const { user } = await start('You')
    await startTurningPoint(user, 2, 'Opponent')
    await undo(user)
    expect(screen.getByTestId('centre-panel')).toHaveTextContent('Turning point 1 of 4')
    expect([value('player', 'cp'), value('opponent', 'cp')]).toEqual(['3', '3'])
    expect(screen.getByTestId('player-score-tile')).toHaveTextContent('FIRST')
  })

  it('undoing turning point 1 goes back to before the game and resets the timer', async () => {
    const { user } = await start()
    await undo(user)
    expect(button('Start game')).toBeInTheDocument()
    expect(timer.reset).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('undoing the result plays on, with the timer running again', async () => {
    const { user } = await start()
    await endGame(user)
    await pick(user, 'Your', 'Crit')
    await pick(user, "Opponent's", 'Crit')
    await user.click(button('Finish game'))
    await undo(user)
    expect(screen.queryByTestId('result-banner')).not.toBeInTheDocument()
    expect(timer.resume).toHaveBeenCalled()
  })
})

describe('KillTeamGameScreen: leaving', () => {
  it('Back reports a game under way as unfinished, and one never started not at all', async () => {
    const before = show()
    await before.user.click(button('Back to game select'))
    expect(before.onBack).toHaveBeenCalledOnce()
    expect(analytics.onKillTeamGameEnded).not.toHaveBeenCalled()
    before.unmount()
    const { user } = await start()
    await user.click(button('Back to game select'))
    expect(analytics.onKillTeamGameEnded).toHaveBeenCalledWith(expect.objectContaining({ turning_point: 1, result: null }))
  })

  it('Help and Settings open from More', async () => {
    const { user, onHelp, onSettings } = show()
    await user.click(button('More: help and settings'))
    await user.click(button('Help'))
    expect(onHelp).toHaveBeenCalledOnce()
    await user.click(button('More: help and settings'))
    await user.click(button('Settings'))
    expect(onSettings).toHaveBeenCalledOnce()
  })

  // A game lives only in memory, so an update waits for it; with no game started there is nothing to lose.
  it('holds an update only once a game has started', async () => {
    const { user, unmount } = show()
    expect(isUpdateHeld()).toBe(false)
    await startTurningPoint(user, 1, 'You')
    expect(isUpdateHeld()).toBe(true)
    unmount()
    expect(isUpdateHeld()).toBe(false)
  })
})
