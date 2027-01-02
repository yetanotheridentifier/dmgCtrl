import type { ReactNode } from 'react'
import { BackIcon, DotsIcon, LogIcon } from '../icons'
import TimerDisplay from './timerDisplay'
import { Button, IconButton, Sheet, Stepper } from './controls'
import { CAPS, MUTED_CAPS, PANEL_BLOCK } from '../../styles/gamePanel'

// The three-column game screen X-Wing and Kill Team share: your column, the centre panel and the
// opponent's column, with the centre panel's pieces and the timer sheet. Both screens change together here.

export type GameResult = 'win' | 'loss' | 'draw'
const RESULT_TEXT: Record<GameResult, string> = { win: 'Game won', loss: 'Game lost', draw: 'Draw' }
const RESULT_COLOUR: Record<GameResult, string> = { win: 'var(--color-success)', loss: 'var(--color-error)', draw: 'var(--color-text-primary)' }

interface GameColumnsProps {
  playerTitle: string
  opponentTitle: string
  backLabel: string
  onBack: () => void
  onLog: () => void
  onMore: () => void
  timer: { label: string; remaining: number; testId: string; onOpen: () => void }
  player: ReactNode
  centre: ReactNode
  opponent: ReactNode
}

export function GameColumns({ playerTitle, opponentTitle, backLabel, onBack, onLog, onMore, timer, player, centre, opponent }: GameColumnsProps) {
  const title = (text: string, align: 'left' | 'right') => <div style={{ ...CAPS, fontSize: '12px', flex: 1, textAlign: align }}>{text}</div>
  const header: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: '8px', height: '44px', flexShrink: 0 }
  const column: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '10px', minHeight: 0 }
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) clamp(180px, 24cqw, 240px) minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)', gap: '12px', color: 'var(--color-text-primary)' }}>
      <div data-testid="player-column" style={column}>
        <div style={header}>
          <IconButton label={backLabel} onClick={onBack}><BackIcon /></IconButton>
          {title(playerTitle, 'left')}
        </div>
        {player}
      </div>

      <div data-testid="centre-panel" style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px', boxSizing: 'border-box', borderRadius: '16px', background: 'var(--color-sheet)', minHeight: 0, overflowY: 'auto', position: 'relative' }}>
        <button
          type="button"
          data-testid="round-timer-btn"
          onClick={timer.onOpen}
          style={{ height: '44px', flexShrink: 0, border: 'none', borderRadius: '12px', background: 'var(--color-surface)', color: 'var(--color-text-primary)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px', fontFamily: 'inherit', cursor: 'pointer' }}
        >
          <span style={{ fontSize: '14px', color: 'var(--color-text-muted)' }}>{timer.label}</span>
          <TimerDisplay remaining={timer.remaining} testId={timer.testId} style={{ fontSize: '18px', fontWeight: 300, letterSpacing: '0.06em' }} />
        </button>
        {centre}
      </div>

      <div data-testid="opponent-column" style={column}>
        <div style={header}>
          {title(opponentTitle, 'right')}
          <button type="button" data-testid="log-btn" aria-label="Log" onClick={onLog} style={{ width: '44px', height: '44px', border: 'none', borderRadius: '12px', background: 'var(--color-surface-raised)', color: 'var(--color-text-body)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <LogIcon />
          </button>
          <IconButton label="More: help and settings" onClick={onMore}><DotsIcon /></IconButton>
        </div>
        {opponent}
      </div>
    </div>
  )
}

function ScoreTile({ side, score, first }: { side: 'player' | 'opponent'; score: number; first: boolean }) {
  return (
    <div data-testid={`${side}-score-tile`} style={{ ...PANEL_BLOCK, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px', padding: '6px 0' }}>
      <span style={CAPS}>{side === 'player' ? 'YOU' : 'OPP'}</span>
      <span data-testid={`${side}-score`} style={{ fontSize: '30px', fontWeight: 300, lineHeight: 1 }}>{score}</span>
      <span style={{ ...MUTED_CAPS, fontSize: '10px', minHeight: '12px' }}>{first ? 'FIRST' : ''}</span>
    </div>
  )
}

// Both scores side by side, FIRST under the player with initiative.
export function ScoreTiles({ player, opponent, first }: { player: number; opponent: number; first: 'player' | 'opponent' | null }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', flexShrink: 0 }}>
      <ScoreTile side="player" score={player} first={first === 'player'} />
      <ScoreTile side="opponent" score={opponent} first={first === 'opponent'} />
    </div>
  )
}

// The screen's next step, filling what height the centre panel has left.
export function BigButton({ testId, title, subtitle, onClick }: { testId: string; title: string; subtitle?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      style={{
        flex: 1,
        minHeight: '48px',
        padding: '0 4px',
        border: 'none',
        borderRadius: '14px',
        background: 'var(--color-accent)',
        color: 'var(--color-on-accent)',
        fontFamily: 'inherit',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '2px',
        cursor: 'pointer',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      {/* Breaks only at a newline in the title, so the button keeps its height in the narrowest panel. */}
      <span style={{ fontSize: '20px', fontWeight: 600, lineHeight: 1.2, whiteSpace: 'pre', textAlign: 'center' }}>{title}</span>
      {subtitle && <span style={{ fontSize: '12px' }}>{subtitle}</span>}
    </button>
  )
}

export function ResultBanner({ result, reason }: { result: GameResult; reason?: string | null }) {
  return (
    <div data-testid="result-banner" style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '2px' }}>
      <span style={{ fontSize: '18px', fontWeight: 600, color: RESULT_COLOUR[result] }}>{RESULT_TEXT[result]}</span>
      {reason && <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>{reason}</span>}
    </div>
  )
}

export interface BreakdownRow {
  key: string
  label: string
  player: number
  opponent: number
}

// Where each side's final score came from, the totals in the colours of who won and who lost.
export function Breakdown({ rows, totals, result }: { rows: BreakdownRow[]; totals: { player: number; opponent: number }; result: GameResult }) {
  const cell: React.CSSProperties = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
  const heading: React.CSSProperties = { ...cell, ...CAPS, fontWeight: 400 }
  return (
    <table data-testid="score-breakdown" style={{ ...PANEL_BLOCK, width: '100%', borderSpacing: 0, padding: '4px 8px', fontSize: '12px', color: 'var(--color-text-body)' }}>
      <thead>
        <tr><th /><th style={heading}>YOU</th><th style={heading}>OPP</th></tr>
      </thead>
      <tbody>
        {rows.map(({ key, label, player, opponent }) => (
          <tr key={key}>
            <td>{label}</td>
            <td data-testid={`breakdown-player-${key}`} style={cell}>{player}</td>
            <td data-testid={`breakdown-opponent-${key}`} style={cell}>{opponent}</td>
          </tr>
        ))}
        <tr style={{ fontWeight: 600 }}>
          <td>Total</td>
          <td data-testid="breakdown-player-total" style={{ ...cell, color: result === 'draw' ? undefined : RESULT_COLOUR[result] }}>{totals.player}</td>
          <td data-testid="breakdown-opponent-total" style={{ ...cell, color: result === 'draw' ? undefined : RESULT_COLOUR[result === 'win' ? 'loss' : 'win'] }}>{totals.opponent}</td>
        </tr>
      </tbody>
    </table>
  )
}

interface TimerSheetProps {
  open: boolean
  title: string
  onClose: () => void
  // Where the game is, such as "Round 3 of 12"; null before the game, when its length can be set.
  progress: string | null
  remaining: number
  minutes: number
  onMinutesChange: (minutes: number) => void
  gameName: string
}

export function TimerSheet({ open, title, onClose, progress, remaining, minutes, onMinutesChange, gameName }: TimerSheetProps) {
  return (
    <Sheet open={open} title={title} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px' }}>
        <span style={{ fontSize: '1rem' }}>{progress ?? 'Before the game'}</span>
        <TimerDisplay remaining={remaining} testId="sheet-timer" style={{ fontSize: '1.6rem', fontWeight: 300 }} />
      </div>
      {progress === null && (
        <>
          <Stepper label="Game length" value={minutes} min={5} max={180} step={5} onChange={onMinutesChange} />
          <div style={{ fontSize: '13px', lineHeight: '19px', color: 'var(--color-text-muted)' }}>
            Minutes, in 5-minute steps until Start game; then it’s fixed for this game. The next {gameName} game starts at the same length.
          </div>
        </>
      )}
      <Button onClick={onClose}>Done</Button>
    </Sheet>
  )
}
