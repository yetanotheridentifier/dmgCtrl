import { describe, it, expect, beforeEach } from 'vitest'
import { gameFromPath, launchScreen, readLastGame, recordLastGame, recordLaunch, launchCount, saveForUpdate, takeForUpdate } from '../utils/appStart'

beforeEach(() => localStorage.clear())

describe('gameFromPath', () => {

  it('reads /swu, /xwing and /killteam, with or without a trailing slash', () => {
    expect(gameFromPath('/killteam', '/')).toBe('killteam')
    expect(gameFromPath('/killteam/', '/')).toBe('killteam')
    expect(gameFromPath('/swu', '/')).toBe('swu')
    expect(gameFromPath('/swu/', '/')).toBe('swu')
    expect(gameFromPath('/xwing', '/')).toBe('xwing')
    expect(gameFromPath('/xwing/index.html', '/')).toBe('xwing')
  })

  it('reads the game under a base path', () => {
    expect(gameFromPath('/dmgCtrl/xwing/', '/dmgCtrl/')).toBe('xwing')
  })

  it('names no game for the root or any other address', () => {
    expect(gameFromPath('/', '/')).toBeNull()
    expect(gameFromPath('/index.html', '/')).toBeNull()
    expect(gameFromPath('/sealed/', '/')).toBeNull()
    expect(gameFromPath('/swuniverse', '/')).toBeNull()
  })

})

describe('launchScreen: the first that applies', () => {

  const none = { tournamentInProgress: false, route: null, startScreen: 'lastGame', lastGame: null } as const

  it('a tournament in progress opens the tournament, whatever else applies', () => {
    expect(launchScreen({ ...none, tournamentInProgress: true, route: 'xwing', startScreen: 'xwing', lastGame: 'xwing' })).toBe('tournament')
  })

  it('an X-Wing tournament in progress opens it, unless an SWU one is in progress too', () => {
    expect(launchScreen({ ...none, xwingTournamentInProgress: true, route: 'swu', startScreen: 'swu', lastGame: 'swu' })).toBe('xwingTournament')
    expect(launchScreen({ ...none, tournamentInProgress: true, xwingTournamentInProgress: true })).toBe('tournament')
  })

  it('/swu or /xwing opens that game’s setup ahead of the start screen', () => {
    expect(launchScreen({ ...none, route: 'swu', startScreen: 'xwing', lastGame: 'xwing' })).toBe('setup')
    expect(launchScreen({ ...none, route: 'xwing', startScreen: 'gameSelect' })).toBe('xwingSetup')
  })

  it('Last game played opens the setup of the game played last', () => {
    expect(launchScreen({ ...none, lastGame: 'xwing' })).toBe('xwingSetup')
    expect(launchScreen({ ...none, lastGame: 'swu' })).toBe('setup')
  })

  it('Last game played with no game played yet opens game select', () => {
    expect(launchScreen(none)).toBe('gameSelect')
  })

  it('SWU or X-Wing opens that setup, whichever was played last', () => {
    expect(launchScreen({ ...none, startScreen: 'swu', lastGame: 'xwing' })).toBe('setup')
    expect(launchScreen({ ...none, startScreen: 'xwing', lastGame: 'swu' })).toBe('xwingSetup')
  })

  // Kill Team has no setup: its game screen is where it opens.
  it('Kill Team opens its game screen, from its address, the start screen or as the last game played', () => {
    expect(launchScreen({ ...none, route: 'killteam' })).toBe('killteam')
    expect(launchScreen({ ...none, startScreen: 'killteam', lastGame: 'swu' })).toBe('killteam')
    expect(launchScreen({ ...none, lastGame: 'killteam' })).toBe('killteam')
  })

  it('Game select opens game select, whichever was played last', () => {
    expect(launchScreen({ ...none, startScreen: 'gameSelect', lastGame: 'xwing' })).toBe('gameSelect')
  })

})

describe('the last game played', () => {

  it('is none until a game is recorded', () => {
    expect(readLastGame()).toBeNull()
  })

  it('is remembered once recorded, and the latest wins', () => {
    recordLastGame('xwing')
    expect(readLastGame()).toBe('xwing')
    recordLastGame('swu')
    expect(readLastGame()).toBe('swu')
  })

  it('ignores a stored value that is not a game', () => {
    localStorage.setItem('last_game', 'chess')
    expect(readLastGame()).toBeNull()
  })

})

describe('launches', () => {

  it('counts each launch', () => {
    expect(launchCount()).toBe(0)
    recordLaunch()
    expect(launchCount()).toBe(1)
    recordLaunch()
    expect(launchCount()).toBe(2)
  })

})

describe('the screen kept across an update reload', () => {

  const noTournaments = { tournamentInProgress: false, xwingTournamentInProgress: false }

  beforeEach(() => sessionStorage.clear())

  it('comes back once, with the screens Back returns to', () => {
    saveForUpdate({ screen: 'settings', backStack: ['xwingSetup'] })
    expect(takeForUpdate(noTournaments)).toEqual({ screen: 'settings', backStack: ['xwingSetup'] })
    expect(takeForUpdate(noTournaments)).toBeNull()
  })

  it('is none when nothing was kept', () => {
    expect(takeForUpdate(noTournaments)).toBeNull()
  })

  /** sessionStorage survives a reload but not a fresh launch, so a relaunch opens as it always has. */
  it('is kept for the session, not for good', () => {
    saveForUpdate({ screen: 'help', backStack: ['setup'] })
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(1)
  })

  it('is none for a game: a game is never reloaded', () => {
    saveForUpdate({ screen: 'game', backStack: [] })
    expect(takeForUpdate(noTournaments)).toBeNull()
    saveForUpdate({ screen: 'help', backStack: ['xwing'] })
    expect(takeForUpdate(noTournaments)).toBeNull()
    saveForUpdate({ screen: 'help', backStack: ['killteam'] })
    expect(takeForUpdate(noTournaments)).toBeNull()
  })

  it('is none for a tournament screen once that tournament is over', () => {
    saveForUpdate({ screen: 'tournament', backStack: [] })
    expect(takeForUpdate(noTournaments)).toBeNull()
    saveForUpdate({ screen: 'help', backStack: ['xwingTournament'] })
    expect(takeForUpdate(noTournaments)).toBeNull()
    saveForUpdate({ screen: 'help', backStack: ['xwingTournament'] })
    expect(takeForUpdate({ ...noTournaments, xwingTournamentInProgress: true })).toEqual({ screen: 'help', backStack: ['xwingTournament'] })
  })

  it('ignores anything stored that is not a screen', () => {
    sessionStorage.setItem('update_resume', JSON.stringify({ screen: 'chess', backStack: [] }))
    expect(takeForUpdate(noTournaments)).toBeNull()
    sessionStorage.setItem('update_resume', JSON.stringify({ screen: 'help', backStack: ['chess'] }))
    expect(takeForUpdate(noTournaments)).toBeNull()
    sessionStorage.setItem('update_resume', '{not json')
    expect(takeForUpdate(noTournaments)).toBeNull()
  })

})
