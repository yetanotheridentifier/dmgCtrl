import { useState } from 'react'
import AppScreenLayout from './layout/appScreenLayout'
import { LogDrawer, type LogEntry } from './shared/logDrawer'
import { Button, SegmentedControl, Sheet } from './shared/controls'
import { BigButton, Breakdown, GameColumns, ResultBanner, ScoreTiles, TimerSheet } from './shared/gameColumns'
import { PANEL_BLOCK } from '../styles/gamePanel'
import { OPS, TURNING_POINTS, cpGains, finalTotal, maxOf, opsTotal, primaryBonus, resultOf, type KillTeamState, type Op, type ScoreKey, type Side } from '../utils/killTeam'

interface Props {
  game: KillTeamState
  timerRemaining: number
  timerMinutes: number
  onTimerMinutesChange: (minutes: number) => void
  onStartTurningPoint: (first: Side) => void
  onScore: (side: Side, key: ScoreKey, by: 1 | -1) => void
  onPrimary: (side: Side, op: Op) => void
  onFinish: () => void
  onRematch: () => void
  logEntries: LogEntry[]
  logOpen: boolean
  onLogToggle: () => void
  onLogUndo: () => void
  onBack: () => void
  onHelp: () => void
  onSettings: () => void
}

const OP_LABEL: Record<Op, string> = { crit: 'Crit', tac: 'Tac', kill: 'Kill' }
const ROWS: { key: ScoreKey; label: string; name: string }[] = [
  ...OPS.map(op => ({ key: op, label: OP_LABEL[op], name: `${OP_LABEL[op]} Op` })),
  { key: 'cp', label: 'CP', name: 'CP' },
]

const stepStyle = (disabled: boolean): React.CSSProperties => ({
  width: '56px',
  height: '44px',
  flexShrink: 0,
  padding: 0,
  border: 'none',
  borderRadius: '12px',
  background: 'var(--color-tonal)',
  color: disabled ? 'var(--color-text-disabled)' : 'var(--color-tonal-text)',
  fontFamily: 'inherit',
  fontSize: '22px',
  cursor: disabled ? 'default' : 'pointer',
  WebkitTapHighlightColor: 'transparent',
})

// One player's ops and CP, each with its −/+, sharing out the column's height.
function ScoreRows({ side, scores, locked, onScore }: {
  side: Side
  scores: KillTeamState['player']
  locked: boolean
  onScore: Props['onScore']
}) {
  const whose = side === 'player' ? 'your' : "opponent's"
  return (
    <div style={{ ...PANEL_BLOCK, background: 'var(--color-sheet)', flex: 1, minHeight: 0, padding: '4px 12px', display: 'flex', flexDirection: 'column', justifyContent: 'space-around' }}>
      {ROWS.map(({ key, label, name }) => {
        const atMin = locked || scores[key] <= 0
        const atMax = locked || scores[key] >= maxOf(key)
        return (
          <div key={key} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: '15px', color: 'var(--color-text-body)' }}>{label}</span>
            <button type="button" aria-label={`Take 1 from ${whose} ${name}`} disabled={atMin} onClick={() => onScore(side, key, -1)} style={stepStyle(atMin)}>−</button>
            <span data-testid={`${side}-${key}`} style={{ width: '30px', flexShrink: 0, textAlign: 'center', fontSize: '24px', fontWeight: 300, fontVariantNumeric: 'tabular-nums', color: key === 'cp' ? 'var(--color-epic)' : undefined }}>{scores[key]}</span>
            <button type="button" aria-label={`Add 1 to ${whose} ${name}`} disabled={atMax} onClick={() => onScore(side, key, 1)} style={stepStyle(atMax)}>+</button>
          </div>
        )
      })}
    </div>
  )
}

export default function KillTeamGameScreenView(props: Props) {
  const { game, onScore, onPrimary, onBack, onHelp, onSettings } = props
  const [openSheet, setOpenSheet] = useState<null | 'more' | 'timer' | 'initiative' | 'end'>(null)
  const close = () => setOpenSheet(null)

  const { turningPoint, gameOver } = game
  const started = turningPoint > 0
  const playing = started && !gameOver
  const next = turningPoint + 1
  const result = resultOf(game)
  const totals = { player: finalTotal(game, 'player'), opponent: finalTotal(game, 'opponent') }

  const rows = (side: Side) => <ScoreRows side={side} scores={game[side]} locked={!playing} onScore={onScore} />

  const centre = gameOver ? (
    <>
      <ResultBanner result={result} />
      <Breakdown
        rows={[
          ...OPS.map(op => ({ key: op, label: OP_LABEL[op], player: game.player[op], opponent: game.opponent[op] })),
          { key: 'primary', label: 'Primary', player: primaryBonus(game, 'player'), opponent: primaryBonus(game, 'opponent') },
        ]}
        totals={totals}
        result={result}
      />
      <div style={{ flex: 1 }} />
      <Button variant="primary" onClick={props.onRematch}>Rematch</Button>
    </>
  ) : (
    <>
      <ScoreTiles player={opsTotal(game, 'player')} opponent={opsTotal(game, 'opponent')} first={game.initiative} />
      <div style={{ flex: 1, minHeight: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontSize: '14px', color: 'var(--color-text-body)' }}>
        {started ? `Turning point ${turningPoint} of ${TURNING_POINTS}` : 'Choose who has initiative to start'}
      </div>
      {!started ? <Button variant="primary" onClick={() => setOpenSheet('initiative')} style={{ minHeight: '56px' }}>Start game</Button>
        : turningPoint < TURNING_POINTS ? <BigButton testId="next-btn" title={'Next\nturning point'} onClick={() => setOpenSheet('initiative')} />
        : <BigButton testId="next-btn" title="End game" subtitle="Reveal primary ops" onClick={() => setOpenSheet('end')} />}
    </>
  )

  const initiativeChoice = (first: Side) => {
    const gains = cpGains(next, first)
    return (
      <Button key={first} onClick={() => { close(); props.onStartTurningPoint(first) }} style={{ minHeight: '72px' }}>
        <span style={{ display: 'block', fontSize: '1.15rem' }}>{first === 'player' ? 'You' : 'Opponent'}</span>
        <span style={{ display: 'block', fontSize: '0.8rem', marginTop: '2px' }}>{`You +${gains.player} CP, opponent +${gains.opponent} CP`}</span>
      </Button>
    )
  }

  const primaryChoice = (side: Side) => {
    const name = side === 'player' ? 'Your primary op' : "Opponent's primary op"
    return (
      <div key={side} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '14px', color: 'var(--color-text-body)' }}>
          <span>{name}</span>
          <span>{`${opsTotal(game, side)} + ${primaryBonus(game, side)} = ${totals[side]} VP`}</span>
        </div>
        <SegmentedControl label={name} options={OPS.map(op => ({ value: op, label: OP_LABEL[op] }))} value={game.primary[side]} onChange={op => onPrimary(side, op)} />
      </div>
    )
  }

  return (
    <AppScreenLayout>
      <GameColumns
        playerTitle="YOU"
        opponentTitle="OPPONENT"
        backLabel="Back to game select"
        onBack={onBack}
        onLog={props.onLogToggle}
        onMore={() => setOpenSheet('more')}
        timer={{ label: 'Timer', remaining: props.timerRemaining, testId: 'kill-team-timer', onOpen: () => setOpenSheet('timer') }}
        player={rows('player')}
        centre={centre}
        opponent={rows('opponent')}
      />

      <LogDrawer open={props.logOpen} entries={props.logEntries} onClose={props.onLogToggle} onUndo={props.onLogUndo} />

      <Sheet open={openSheet === 'initiative'} title={`Turning point ${next}`} onClose={close}>
        <div style={{ fontSize: '15px', color: 'var(--color-text-body)' }}>Who has initiative?</div>
        {initiativeChoice('player')}
        {initiativeChoice('opponent')}
      </Sheet>

      <Sheet open={openSheet === 'end'} title="End game" onClose={close}>
        {primaryChoice('player')}
        {primaryChoice('opponent')}
        <div style={{ fontSize: '13px', lineHeight: '19px', color: 'var(--color-text-muted)' }}>Each primary op scores half its points again, rounded up.</div>
        <Button variant="primary" disabled={!game.primary.player || !game.primary.opponent} onClick={() => { close(); props.onFinish() }}>Finish game</Button>
      </Sheet>

      <Sheet open={openSheet === 'more'} title="More" onClose={close}>
        {playing && <Button onClick={() => setOpenSheet('end')}>End game</Button>}
        <Button onClick={() => { close(); onHelp() }}>Help</Button>
        <Button onClick={() => { close(); onSettings() }}>Settings</Button>
      </Sheet>

      <TimerSheet
        open={openSheet === 'timer'}
        title="Turning point and timer"
        onClose={close}
        progress={started ? `Turning point ${turningPoint} of ${TURNING_POINTS}` : null}
        remaining={props.timerRemaining}
        minutes={props.timerMinutes}
        onMinutesChange={props.onTimerMinutesChange}
        gameName="Kill Team"
      />
    </AppScreenLayout>
  )
}
