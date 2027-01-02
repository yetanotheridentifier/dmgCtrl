import type { Base } from '../hooks/useBases'
import type { Point } from '../hooks/useDragScrubber'
import type { MatchResult } from '../hooks/useMatch'
import type { ForceTokenDisplay } from '../hooks/useUserSettings'

// Styles and words the one-player and two-player SWU game screens share (components: swuGamePieces.tsx).

export const CARD_NATURAL_WIDTH = 1560
export const CARD_NATURAL_HEIGHT = 1120
export const CARD_ASPECT_RATIO = CARD_NATURAL_WIDTH / CARD_NATURAL_HEIGHT

// The frame round a base card wherever it is drawn (setup, in every mode, and the game screens): a 2px
// border and a 20px glow, in the accent unless a screen marks the card out. Longhands, so a colour
// from a custom property survives where the border shorthand would not parse it.
export const cardBorder = (colour = 'var(--color-accent)'): React.CSSProperties => ({ borderWidth: '2px', borderStyle: 'solid', borderColor: colour })
export const cardGlow = (colour = 'var(--color-accent)') => `0 0 20px color-mix(in srgb, ${colour} 30%, transparent)`

// A card image stored on its side, turned upright in a card-shaped box. Its layout box is the box's
// height wide and the box's width tall (each percentage taken against the other side, which the card's
// shape relates), centred, then turned to fill it.
export const rotatedArt = (deg: number, fit: 'cover' | 'contain'): React.CSSProperties => ({
  position: 'absolute',
  top: '50%',
  left: '50%',
  width: `${100 * CARD_NATURAL_HEIGHT / CARD_NATURAL_WIDTH}%`,
  height: `${100 * CARD_NATURAL_WIDTH / CARD_NATURAL_HEIGHT}%`,
  objectFit: fit,
  transform: `translate(-50%, -50%) rotate(${deg}deg)`,
})

// Where a base prints its text box (the epic action), in percent of the card's height: its top border
// measures 62.6% to 62.8% on the printed art. The readout on the open art (Start, the damage and HP left)
// stands on a line just above it and grows upward, in the same place on every base, so it never covers
// an epic action's text. The shading behind the readout follows it.
export const EPIC_TEXT_TOP = 62
export const READOUT_BOTTOM = EPIC_TEXT_TOP - 1
// Where the damage readout's middle falls, for the shading.
export const READOUT_MIDDLE = READOUT_BOTTOM - 15

// How far to the side of the finger a drag's amount floats, and how close it may come to the screen's edge.
export const FINGER_GAP = 70
export const AMOUNT_MARGIN = 32

const clamp = (n: number, low: number, high: number) => Math.round(Math.min(high, Math.max(low, n)))

// Where on the screen a drag's amount has its middle: level with the finger as its player sees it (the
// view turned `turn` degrees clockwise), kept on a screen `width` by `height`. It sits on the player's
// right when the drag started left of the middle, and on their left otherwise. The start decides, so
// the amount does not change sides under a finger that crosses the middle.
export function besideFinger(start: Point, finger: Point, turn: number, width: number, height: number) {
  const radians = (turn * Math.PI) / 180
  const right = { x: Math.cos(radians), y: Math.sin(radians) }
  const startedRightBy = Math.round((start.clientX - width / 2) * right.x + (start.clientY - height / 2) * right.y)
  const gap = startedRightBy < 0 ? FINGER_GAP : -FINGER_GAP
  return {
    left: clamp(finger.clientX + gap * right.x, AMOUNT_MARGIN, width - AMOUNT_MARGIN),
    top: clamp(finger.clientY + gap * right.y, AMOUNT_MARGIN, height - AMOUNT_MARGIN),
  }
}

export const RESULT_WORD: Record<MatchResult, string> = { won: 'won', lost: 'lost', drawn: 'drawn' }

// Whether a base has an epic action to mark: its text can be a passive ability instead.
export const hasEpicAction = (base: Base) => /epic action/i.test(base.epicAction)

// Which of the Force and the epic action a base shows, on every SWU game screen.
export function baseControls(base: Base, forceTokenDisplay: ForceTokenDisplay) {
  const isMysticMonastery = base.set === 'LOF' && base.number === '022'
  const isForceBase = /the force is with you/i.test(base.epicAction)
  const forceShown = forceTokenDisplay !== 'always-off'
  return {
    showForce: forceShown && !isMysticMonastery && (forceTokenDisplay === 'always-on' || isForceBase),
    showMysticMonastery: forceShown && isMysticMonastery,
    showEpicAction: hasEpicAction(base),
  }
}

// A size on the card: n hundredths of its height, given one hundredth as `unit`.
export const scaled = (unit: string, n: number) => `calc(${n} * ${unit})`

export const marginButton = (extra: React.CSSProperties = {}): React.CSSProperties => ({
  width: '60px',
  height: '52px',
  flexShrink: 0,
  border: 'none',
  borderRadius: '12px',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  cursor: 'pointer',
  WebkitTapHighlightColor: 'transparent',
  userSelect: 'none',
  WebkitUserSelect: 'none',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '2px',
  background: 'var(--color-surface-raised)',
  color: 'var(--color-text-body)',
  ...extra,
})

export const DISABLED_BTN: React.CSSProperties = {
  background: 'var(--color-surface)',
  color: 'var(--color-text-disabled)',
  cursor: 'default',
  boxShadow: 'none',
}

// An initiative control, in one player and two: outlined until its side takes the initiative, then filled.
export const initiativeLook = (held: boolean): React.CSSProperties => (held
  ? { border: 'none', background: 'var(--color-accent)', color: 'var(--color-on-accent)', fontWeight: 700 }
  : { border: '2px solid var(--color-surface-raised)', background: 'transparent', color: 'var(--color-text-muted)', fontWeight: 500 })

export const mutedText: React.CSSProperties = { fontSize: '0.85rem', lineHeight: 1.45, color: 'var(--color-text-muted)' }
