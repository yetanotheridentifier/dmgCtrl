import { useState } from 'react'
import { useUserSettings } from '../hooks/useUserSettings'
import { useGameHistory } from '../hooks/useGameHistory'
import { useTimer } from '../hooks/useTimer'
import { useWakeLock } from '../hooks/useWakeLock'
import { useHoldsUpdate } from './shared/updateHold'
import { LandscapeScreen } from './layout/fixedOrientation'
import KillTeamGameScreenView from './killTeamGameScreenView'
import { onKillTeamGameEnded, onKillTeamGameStarted } from '../services/analytics'
import { NEW_GAME, changeScore, cpGains, finalTotal, resultOf, setPrimary, startTurningPoint, type KillTeamState, type Op, type ScoreKey, type Side } from '../utils/killTeam'

interface Props {
  onBack: () => void
  onHelp: () => void
  onSettings: () => void
}

const SCORE_NAME: Record<ScoreKey, string> = { crit: 'Crit Op', tac: 'Tac Op', kill: 'Kill Op', cp: 'CP' }
const RESULT_MESSAGE = { win: 'Game won', loss: 'Game lost', draw: 'Draw' } as const

export default function KillTeamGameScreen({ onBack, onHelp, onSettings }: Props) {
  const { killTeamTimerMinutes, setKillTeamTimerMinutes } = useUserSettings()
  const [game, setGame] = useState<KillTeamState>(NEW_GAME)
  const [logOpen, setLogOpen] = useState(false)
  const log = useGameHistory<KillTeamState>()
  const timer = useTimer(killTeamTimerMinutes * 60)
  const started = game.turningPoint > 0

  useWakeLock(true)
  // A game lives only in memory; before one starts a reload loses nothing.
  useHoldsUpdate(started)

  const handleStartTurningPoint = (first: Side) => {
    const turningPoint = game.turningPoint + 1
    const gains = cpGains(turningPoint, first)
    log.add({
      type: 'round',
      message: `Turning point ${turningPoint}`,
      detail: `${first === 'player' ? 'You have' : 'Opponent has'} initiative. You +${gains.player} CP, opponent +${gains.opponent} CP`,
      color: '#ffffff',
      snapshot: game,
    })
    setGame(startTurningPoint(game, first))
    if (!started) {
      timer.start()
      void onKillTeamGameStarted()
    }
  }

  const handleScore = (side: Side, key: ScoreKey, by: 1 | -1) => {
    const after = changeScore(game, side, key, by)
    log.add({
      type: 'score',
      message: `${side === 'player' ? 'You' : 'Opponent'}: ${SCORE_NAME[key]} ${by > 0 ? '+' : '−'}1 (${after[side][key]})`,
      color: key === 'cp' ? 'var(--color-accent)' : (side === 'player') === (by > 0) ? 'var(--color-success)' : 'var(--color-error)',
      snapshot: game,
    })
    setGame(after)
  }

  const handleFinish = () => {
    log.add({
      type: 'game-result',
      message: RESULT_MESSAGE[resultOf(game)],
      detail: `${finalTotal(game, 'player')} to ${finalTotal(game, 'opponent')}, with primary ops`,
      color: '#ffffff',
      snapshot: game,
    })
    setGame({ ...game, gameOver: true })
    timer.stop()
  }

  const handleUndo = () => {
    const entry = log.undoLast()
    if (!entry) return
    setGame(entry.snapshot)
    if (entry.snapshot.turningPoint === 0) {
      timer.reset()
      setLogOpen(false)
    } else if (game.gameOver && !timer.isExpired) {
      timer.resume()
    }
  }

  // A game left unfinished is reported with no result.
  const reportEnded = () => {
    if (!started) return
    void onKillTeamGameEnded({
      turning_point: game.turningPoint,
      player_score: finalTotal(game, 'player'),
      opponent_score: finalTotal(game, 'opponent'),
      result: game.gameOver ? resultOf(game) : null,
      elapsed_seconds: killTeamTimerMinutes * 60 - timer.remaining,
      timer_expired: timer.isExpired,
    })
  }

  const handleBack = () => {
    reportEnded()
    onBack()
  }

  const handleRematch = () => {
    reportEnded()
    log.reset()
    setGame(NEW_GAME)
    timer.reset()
  }

  return (
    <LandscapeScreen>
      <KillTeamGameScreenView
        game={game}
        timerRemaining={timer.remaining}
        timerMinutes={killTeamTimerMinutes}
        onTimerMinutesChange={setKillTeamTimerMinutes}
        onStartTurningPoint={handleStartTurningPoint}
        onScore={handleScore}
        onPrimary={(side: Side, op: Op) => setGame(setPrimary(game, side, op))}
        onFinish={handleFinish}
        onRematch={handleRematch}
        logEntries={log.entries}
        logOpen={logOpen}
        onLogToggle={() => setLogOpen(o => !o)}
        onLogUndo={handleUndo}
        onBack={handleBack}
        onHelp={onHelp}
        onSettings={onSettings}
      />
    </LandscapeScreen>
  )
}
