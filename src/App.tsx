import { useState, useEffect, lazy, Suspense } from 'react'
import { SwuSplash, SwuOffline } from './components/swuCardDataScreens'
import GameSelectScreen from './components/gameSelectScreen'
import InstallBanner from './components/installBanner'
import { useInstallPrompt } from './hooks/useInstallPrompt'
import { gameFromPath, launchScreen, readLastGame, recordLastGame, saveForUpdate, takeForUpdate, type Game, type Screen } from './utils/appStart'
import { useAppUpdate } from './hooks/useAppUpdate'
import { useHoldsUpdate } from './components/shared/updateHold'
import SwuSetupScreen from './components/swuSetupScreen'
import SwuGameScreen from './components/swuGameScreen'
import SwuTwinSunsGame from './components/swuTwinSunsGame'
import KillTeamGameScreen from './components/killTeamGameScreen'
import { XwingListsProvider } from './hooks/useXwingLists'
import SwuTournamentScreen from './components/swuTournamentScreen'
import HelpScreen, { type HelpSource } from './components/helpScreen'
import SettingsScreen from './components/settingsScreen'
import { Base, useBases } from './hooks/useBases'
import { clearXwingSetupSession, type XwingMatchType, type XwingScenario } from './hooks/useXwingSetup'
import type { XwingPilot } from './utils/parseXwsText'
import { useTournament } from './hooks/useTournament'
import { useXwingTournament, type XwingRoundResult, type XwingTournamentList } from './hooks/useXwingTournament'
import { useUserSettings } from './hooks/useUserSettings'
import { onAppStart, onAppInstall, onAppResume, onTournamentRoundCompleted, onTournamentStarted } from './services/analytics'
import type { PlayMode, SetupMode } from './utils/playMode'
import type { TournamentSettings } from './hooks/useSwuSetup'
import { limitedBaseOptions } from './utils/formatFilter'

// The X-Wing screens carry the XWA card table, so they load as their own chunk on entering X-Wing
// rather than in the bundle every SWU player downloads. The service worker precaches the chunk, so
// X-Wing still works offline.
const XwingSetupScreen = lazy(() => import('./components/xwingSetupScreen'))
const XwingGameScreen = lazy(() => import('./components/xwingGameScreen'))
const XwingListsScreen = lazy(() => import('./components/xwingListsScreen'))
const XwingTournamentScreen = lazy(() => import('./components/xwingTournamentScreen'))

// The install banner shows only on these: never over a game.
const BANNER_SCREENS: Screen[] = ['gameSelect', 'setup', 'xwingSetup']

// Settings shows the settings of the game it was opened from, and every game's from game select.
const gameOfScreen = (screen: Screen | undefined): Game | undefined =>
  screen === 'gameSelect' || screen === undefined ? undefined : screen === 'killteam' ? 'killteam' : screen.startsWith('xwing') ? 'xwing' : 'swu'

// Help opens at the section for the screen it was opened from.
const helpSourceOf = (screen: Screen | undefined): HelpSource =>
  screen === 'gameSelect' ? 'gameSelect' :
  screen === 'game' ? 'game' :
  screen === 'tournament' ? 'tournament' :
  screen === 'xwing' ? 'xwing' :
  screen === 'xwingSetup' ? 'xwingSetup' :
  screen === 'xwingLists' ? 'xwingLists' :
  screen === 'xwingTournament' ? 'xwingTournament' :
  screen === 'killteam' ? 'killteam' :
  'setup'

function AppScreens() {
  const { startScreen } = useUserSettings()
  const {
    tournament,
    matchInProgress,
    isComplete,
    totals,
    points,
    startTournament,
    startMatch,
    completeMatch,
    dropTournament,
  } = useTournament()
  const xwingTournament = useXwingTournament()
  // Where the app opens is settled once, at launch. SWU setup that has no card data yet shows the
  // splash or the offline screen in its place (below), so nothing else waits for SWU card data.
  // Sealed, a separate app, opens Settings at ?settings: every game's, with Back to game select.
  // A reload into a new version reopens the screen it left, ahead of all of that.
  const [settingsLink] = useState(() => new URLSearchParams(window.location.search).has('settings'))
  const [resumed] = useState(() => takeForUpdate({
    tournamentInProgress: tournament !== null,
    xwingTournamentInProgress: xwingTournament.tournament !== null,
  }))
  const [screen, setScreen] = useState<Screen>(() => resumed ? resumed.screen : settingsLink ? 'settings' : launchScreen({
    tournamentInProgress: tournament !== null,
    xwingTournamentInProgress: xwingTournament.tournament !== null,
    route: gameFromPath(window.location.pathname, import.meta.env.BASE_URL),
    startScreen,
    lastGame: readLastGame(),
  }))
  const [backStack, setBackStack] = useState<Screen[]>(() => resumed ? resumed.backStack : settingsLink ? ['gameSelect'] : [])
  const [selectedBase, setSelectedBase] = useState<Base | null>(null)
  // Two players: their base. Held for this session only, so a tournament resumed after a reload plays one-player.
  const [selectedTheirBase, setSelectedTheirBase] = useState<Base | null>(null)
  // Twin Suns: the opponents' bases by seat, while a Twin Suns game is open.
  const [twinSunsSeats, setTwinSunsSeats] = useState<(Base | null)[] | null>(null)
  const [selectedPlayMode, setSelectedPlayMode] = useState<PlayMode>('casual')
  const [isInGame, setIsInGame] = useState(false)
  const [isInXwing, setIsInXwing] = useState(false)
  const [isInKillTeam, setIsInKillTeam] = useState(screen === 'killteam')
  const [isInXwingSetup, setIsInXwingSetup] = useState(screen === 'xwingSetup' || backStack.includes('xwingSetup'))
  // Squad Lists opened from a list sheet's Import XWS starts at the paste box.
  const [xwingListsImport, setXwingListsImport] = useState(false)
  const [xwingPlayerDeficit, setXwingPlayerDeficit] = useState(0)
  const [xwingOpponentDeficit, setXwingOpponentDeficit] = useState(0)
  const [xwingScenario, setXwingScenario] = useState<XwingScenario>('None')
  const [xwingMatchType, setXwingMatchType] = useState<XwingMatchType>('Casual')
  const [xwingPlayerPilots, setXwingPlayerPilots] = useState<XwingPilot[]>([])
  const [xwingOpponentPilots, setXwingOpponentPilots] = useState<XwingPilot[]>([])
  // Each game started is a fresh game screen, whatever was mounted before it.
  const [xwingGameKey, setXwingGameKey] = useState(0)
  const [isXwingTournamentGame, setIsXwingTournamentGame] = useState(false)
  const [tournamentCurrentBase, setTournamentCurrentBase] = useState<Base | null>(null)
  const [hasPlayedGameInCurrentMatch, setHasPlayedGameInCurrentMatch] = useState(false)
  const [helpSource, setHelpSource] = useState<HelpSource>(() => helpSourceOf(backStack[backStack.length - 1]))
  const { loading, bases, error: basesError, retry: retryBases } = useBases()
  const install = useInstallPrompt()

  // A game lives only in memory, and stays mounted under Help, Settings and its tournament. Kill Team,
  // whose screen opens before a game starts, holds for itself once one has.
  useHoldsUpdate(isInGame || isInXwing)
  useAppUpdate(() => saveForUpdate({ screen, backStack }))

  useEffect(() => { void onAppStart() }, [])

  // A game counts as played once it opens.
  useEffect(() => {
    if (screen === 'setup') recordLastGame('swu')
    if (screen === 'xwingSetup') recordLastGame('xwing')
    if (screen === 'killteam') recordLastGame('killteam')
  }, [screen])

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    if (isStandalone && !localStorage.getItem('pwa_install_tracked')) {
      localStorage.setItem('pwa_install_tracked', '1')
      const navStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone
      const platform = navStandalone === true ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'other'
      void onAppInstall(platform)
    }
  }, [])

  useEffect(() => {
    let hasBeenHidden = false
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hasBeenHidden = true
      } else if (document.visibilityState === 'visible' && hasBeenHidden) {
        void onAppResume()
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [])

  // X-Wing setup stays mounted from here until Back to game select, so its choices survive
  // Squad Lists, Help, Settings and a game (a rematch is one tap).
  const enterXwingSetup = () => {
    setIsInXwingSetup(true)
    setScreen('xwingSetup')
  }

  const leaveXwingSetup = () => {
    clearXwingSetupSession()
    setIsInXwingSetup(false)
    setScreen('gameSelect')
  }

  // Setup passes their base too in 2 players, which opens the two-player game screen; in Twin Suns, the
  // opponents' seats, which open the Twin Suns game. Setup keeps the seats, so a reload loses nothing.
  const handleConfirm = (base: Base, mode: SetupMode, theirBase?: Base, seats?: (Base | null)[]) => {
    if (mode === 'tournament') {
      // Back to the tournament under way; a new one is started from the setup start sheet.
      if (tournament !== null) setScreen('tournament')
      return
    }
    setSelectedBase(base)
    setSelectedTheirBase(theirBase ?? null)
    setTwinSunsSeats(seats ?? null)
    setSelectedPlayMode('casual')
    setIsInGame(true)
    setScreen('game')
  }

  // Start round 1 goes straight to the game: the tournament and its first match start together.
  const handleStartTournament = (base: Base, { format, playMode, totalRounds }: TournamentSettings, theirBase?: Base) => {
    void onTournamentStarted(format, playMode, totalRounds)
    startTournament(base, format, playMode, totalRounds)
    startMatch()
    setSelectedBase(base)
    setSelectedTheirBase(theirBase ?? null)
    setTwinSunsSeats(null)
    setTournamentCurrentBase(base)
    setHasPlayedGameInCurrentMatch(false)
    setSelectedPlayMode(playMode)
    setIsInGame(true)
    setScreen('game')
  }

  const handleGoToGame = (playMode: 'bo1' | 'bo3', newBase?: Base) => {
    if (newBase) setTournamentCurrentBase(newBase)
    // matchInProgress is false when starting game 1 of any match (React state not yet updated
    // from startMatch() in the same handler); true when continuing mid-match for game 2/3.
    if (!matchInProgress) setHasPlayedGameInCurrentMatch(false)
    setSelectedPlayMode(playMode)
    setIsInGame(true)
    setScreen('game')
  }

  const handleMatchComplete = (result: 'won' | 'lost' | 'drawn', playerScore: number, opponentScore: number) => {
    const roundNumber = (tournament?.rounds.length ?? 0)
    void onTournamentRoundCompleted(roundNumber, result, playerScore, opponentScore, tournament?.format ?? '', selectedPlayMode)
    completeMatch(result, playerScore, opponentScore)
    setHasPlayedGameInCurrentMatch(false)
    setIsInGame(false)
    setScreen('tournament')
  }

  const handleBack = (gamesCompleted = 0) => {
    if (tournament !== null) {
      if (matchInProgress) setHasPlayedGameInCurrentMatch(gamesCompleted > 0)
      setScreen('tournament')
      return
    }
    setIsInGame(false)
    setScreen('setup')
  }

  const handleTournamentDrop = () => {
    setTournamentCurrentBase(null)
    setHasPlayedGameInCurrentMatch(false)
    setIsInGame(false)
    setScreen('setup')
  }

  const handleHelp = () => {
    setHelpSource(helpSourceOf(screen))
    setBackStack(prev => [...prev, screen])
    setScreen('help')
  }

  const handleSettings = () => {
    setBackStack(prev => [...prev, screen])
    setScreen('settings')
  }

  const handleXwingLists = (startAtImport = false) => {
    setXwingListsImport(startAtImport)
    setBackStack(prev => [...prev, screen])
    setScreen('xwingLists')
  }

  const handleXwingStart = (playerDeficit: number, opponentDeficit: number, scenario: XwingScenario, playerPilots: XwingPilot[], opponentPilots: XwingPilot[], matchType: XwingMatchType, inTournament = false) => {
    setXwingMatchType(matchType)
    setXwingPlayerDeficit(playerDeficit)
    setXwingOpponentDeficit(opponentDeficit)
    setXwingScenario(scenario)
    setXwingPlayerPilots(playerPilots)
    setXwingOpponentPilots(opponentPilots)
    setIsXwingTournamentGame(inTournament)
    setXwingGameKey(k => k + 1)
    setIsInXwing(true)
    setScreen('xwing')
  }

  const handleXwingBack = () => {
    setIsInXwing(false)
    enterXwingSetup()
  }

  // A tournament round's game: your list for the tournament against the round's opponent.
  const playXwingRound = (player: XwingTournamentList, opponent: XwingTournamentList, scenario: XwingScenario) => {
    handleXwingStart(player.deficit, opponent.deficit, scenario, player.pilots, opponent.pilots, 'Tournament', true)
  }

  // Start round 1 goes straight to the game: the tournament and its first round start together.
  const handleXwingStartTournament = (totalRounds: number, scenario: XwingScenario, player: XwingTournamentList, opponent: XwingTournamentList) => {
    xwingTournament.startTournament(totalRounds, scenario, player, opponent)
    playXwingRound(player, opponent, scenario)
  }

  const handleXwingNextRound = (opponent: XwingTournamentList, scenario: XwingScenario) => {
    const t = xwingTournament.tournament
    if (!t) return
    xwingTournament.startRound(opponent, scenario)
    playXwingRound(t.player, opponent, scenario)
  }

  // The game is still mounted unless the app was closed mid-round; then the round starts afresh.
  const handleXwingReturnToRound = () => {
    const t = xwingTournament.tournament
    if (isInXwing && isXwingTournamentGame) {
      setScreen('xwing')
    } else if (t && t.rounds.length > 0) {
      const round = t.rounds[t.rounds.length - 1]
      playXwingRound(t.player, round.opponent, round.scenario)
    }
  }

  const handleXwingRoundComplete = (result: XwingRoundResult, playerScore: number, opponentScore: number) => {
    xwingTournament.completeRound(result, playerScore, opponentScore)
    setIsInXwing(false)
    setScreen('xwingTournament')
  }

  // Drop and Finish both clear the tournament and return to setup.
  const handleXwingTournamentEnd = () => {
    xwingTournament.dropTournament()
    setIsInXwing(false)
    enterXwingSetup()
  }

  const handleOverlayBack = () => {
    const target = backStack[backStack.length - 1] ?? 'setup'
    setBackStack(prev => prev.slice(0, -1))
    setScreen(target)
  }

  const banner = install.showBanner && install.platform && BANNER_SCREENS.includes(screen)
    ? <InstallBanner platform={install.platform} onInstall={install.onInstall} onDismiss={install.onDismiss} />
    : null
  // Over a setup screen the banner floats at the foot; game select makes room for it under its tiles.
  const floatingBanner = banner && (
    <div style={{ position: 'fixed', left: 'var(--edge-left)', right: 'var(--edge-right)', bottom: 'var(--edge-bottom)', zIndex: 200 }}>
      {banner}
    </div>
  )

  if (screen === 'gameSelect') {
    return (
      <GameSelectScreen
        lastGame={readLastGame()}
        onSelectSwu={() => setScreen('setup')}
        onSelectXwing={enterXwingSetup}
        onSelectKillTeam={() => { setIsInKillTeam(true); setScreen('killteam') }}
        onHelp={handleHelp}
        onSettings={handleSettings}
        banner={banner}
      />
    )
  }

  if (screen === 'setup') {
    // SWU setup needs card data: none yet means the splash while it loads, or the offline screen.
    if (bases.length === 0 && loading) return <SwuSplash />
    if (bases.length === 0 && basesError) {
      return <SwuOffline onRetry={retryBases} onPlayXwing={enterXwingSetup} onBack={() => setScreen('gameSelect')} />
    }
    return (
      <>
        <SwuSetupScreen
          onConfirm={handleConfirm}
          onStartTournament={handleStartTournament}
          tournamentInProgress={tournament !== null}
          onHelp={handleHelp}
          onBack={() => setScreen('gameSelect')}
          onSettings={handleSettings}
        />
        {floatingBanner}
      </>
    )
  }

  // Keep game and X-Wing setup screens mounted while navigating to help/settings/tournament so game state is preserved.
  // Use tournament.base as fallback when selectedBase is null (e.g. app resumed into an active tournament).
  const gameBase = tournamentCurrentBase ?? selectedBase ?? tournament?.base ?? null
  // In Limited best of 3 the base can change between games, from the game screen's More menu.
  const limitedBo3 = tournament !== null && tournament.format === 'limited' && tournament.playMode === 'bo3'

  return (
    <>
      <Suspense fallback={null}>
        {isInXwingSetup && (
          <div style={screen === 'xwingSetup' ? undefined : { display: 'none' }}>
            <XwingSetupScreen
              onStart={handleXwingStart}
              onBack={leaveXwingSetup}
              onHelp={handleHelp}
              onSettings={handleSettings}
              onLists={() => handleXwingLists()}
              onImport={() => handleXwingLists(true)}
              tournamentInProgress={xwingTournament.tournament !== null}
              onStartTournament={handleXwingStartTournament}
              onGoToTournament={() => setScreen('xwingTournament')}
            />
            {floatingBanner}
          </div>
        )}
        {screen === 'xwingLists' && <XwingListsScreen onBack={handleOverlayBack} onHelp={handleHelp} startWith={xwingListsImport ? 'import' : undefined} />}
        {isInXwing && (
          <div style={screen === 'xwing' ? undefined : { display: 'none' }}>
            <XwingGameScreen
              key={xwingGameKey}
              onBack={isXwingTournamentGame ? () => setScreen('xwingTournament') : handleXwingBack}
              onRoundComplete={isXwingTournamentGame ? handleXwingRoundComplete : undefined}
              onHelp={handleHelp}
              onSettings={handleSettings}
              playerDeficit={xwingPlayerDeficit}
              opponentDeficit={xwingOpponentDeficit}
              scenario={xwingScenario}
              matchType={xwingMatchType}
              playerPilots={xwingPlayerPilots}
              opponentPilots={xwingOpponentPilots}
            />
          </div>
        )}
        {screen === 'xwingTournament' && xwingTournament.tournament && (
          <XwingTournamentScreen
            tournament={xwingTournament.tournament}
            roundInProgress={xwingTournament.roundInProgress}
            isComplete={xwingTournament.isComplete}
            totals={xwingTournament.totals}
            margin={xwingTournament.margin}
            onStartRound={handleXwingNextRound}
            onReturnToRound={handleXwingReturnToRound}
            onDrop={handleXwingTournamentEnd}
            onFinish={handleXwingTournamentEnd}
            onBack={enterXwingSetup}
            onHelp={handleHelp}
            onSettings={handleSettings}
            onLists={handleXwingLists}
          />
        )}
      </Suspense>
      {isInKillTeam && (
        <div style={screen === 'killteam' ? undefined : { display: 'none' }}>
          <KillTeamGameScreen onBack={() => { setIsInKillTeam(false); setScreen('gameSelect') }} onHelp={handleHelp} onSettings={handleSettings} />
        </div>
      )}
      {isInGame && twinSunsSeats && selectedBase && (
        <div style={screen === 'game' ? undefined : { display: 'none' }}>
          <SwuTwinSunsGame
            base={selectedBase}
            seats={twinSunsSeats}
            onBack={() => { setIsInGame(false); setTwinSunsSeats(null); setScreen('setup') }}
            onHelp={handleHelp}
            onSettings={handleSettings}
          />
        </div>
      )}
      {isInGame && !twinSunsSeats && gameBase && (
        <div style={screen === 'game' ? undefined : { display: 'none' }}>
          <SwuGameScreen
            base={gameBase}
            theirBase={selectedTheirBase ?? undefined}
            playMode={selectedPlayMode}
            format={tournament?.format}
            isInTournament={tournament !== null}
            onBack={handleBack}
            onHelp={handleHelp}
            onSettings={handleSettings}
            onMatchComplete={handleMatchComplete}
            changeBaseOptions={limitedBo3 && tournament ? limitedBaseOptions(bases, tournament.base) : undefined}
            onChangeBase={limitedBo3 ? setTournamentCurrentBase : undefined}
          />
        </div>
      )}
      {screen === 'tournament' && tournament && (
        <SwuTournamentScreen
          tournament={tournament}
          matchInProgress={matchInProgress}
          isComplete={isComplete}
          totals={totals}
          points={points}
          hasPlayedGameInCurrentMatch={hasPlayedGameInCurrentMatch}
          startMatch={startMatch}
          dropTournament={dropTournament}
          onGoToGame={handleGoToGame}
          onDrop={handleTournamentDrop}
          onBack={() => setScreen('setup')}
          onHelp={handleHelp}
          onSettings={handleSettings}
        />
      )}
      {screen === 'help' && <HelpScreen onBack={handleOverlayBack} source={helpSource} />}
      {screen === 'settings' && <SettingsScreen game={gameOfScreen(backStack[backStack.length - 1])} onBack={handleOverlayBack} onManageXwingLists={() => handleXwingLists()} />}
    </>
  )
}

// The lists provider sits here, not in main.tsx, so every screen App renders (and App's tests) has it.
function App() {
  return (
    <XwingListsProvider>
      <AppScreens />
    </XwingListsProvider>
  )
}

export default App
