// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GameScreen from '../components/gameScreen'
import { db } from '../data/db'
import type { SavedDeck } from '../data/deckStore'
import type { SwuCard } from '../data/cards'
import type { UseGameOptions } from '../hooks/useGame'
import { legalMoves } from '../engine/legalMoves'
import { SettingsProvider } from '../hooks/useSettings'

/**
 * A unique Pilot in play as a unit and as an upgrade is one title, so the player is asked which copy
 * to defeat. The unit is picked on the board; the upgrade copy has nothing of its own to click, so it
 * is a button naming the Vehicle it is on.
 */

const CARDS: SwuCard[] = [
  { Set: 'TST', Number: '001', Name: 'Test Leader', Type: 'Leader', Cost: '5', Power: '4', HP: '7' },
  { Set: 'TST', Number: '002', Name: 'Test Base', Type: 'Base', HP: '30' },
  { Set: 'TST', Number: '300', Name: 'Filler', Type: 'Unit', Arenas: ['Ground'], Cost: '9', Power: '1', HP: '1' },
  { Set: 'TST', Number: '990', Name: 'Test Shuttle', Type: 'Unit', Arenas: ['Space'], Cost: '0', Power: '1', HP: '3', Traits: ['VEHICLE'] },
  { Set: 'TST', Number: '991', Name: 'Ace Pilot', Type: 'Unit', Arenas: ['Ground'], Cost: '0', Power: '1', HP: '1', Unique: true, Traits: ['PILOT'], FrontText: 'Piloting [C=0] (You may play this as an upgrade on a friendly Vehicle without a Pilot.)' },
]

const deck: SavedDeck = {
  id: 'p', name: 'p', leader: 'TST_001', base: 'TST_002',
  cards: [{ id: 'TST_990', count: 1 }, { id: 'TST_991', count: 2 }, { id: 'TST_300', count: 27 }], importedAt: 1,
}
const fillers: SavedDeck = { id: 'f', name: 'f', leader: 'TST_001', base: 'TST_002', cards: [{ id: 'TST_300', count: 30 }], importedAt: 1 }

const identity = <T,>(arr: T[]) => arr
// The opponent has nothing it can play, so it takes the passive move (listed last).
const OPTS: UseGameOptions = {
  shuffle: identity,
  firstPlayer: 'player',
  opponentDelayMs: 0,
  ai: s => {
    const moves = legalMoves(s)
    return moves.length > 0 ? moves[moves.length - 1] : null
  },
}

describe('a unique Pilot as a unit and as an upgrade, on the game screen', () => {
  beforeEach(async () => {
    await db.cards.clear()
    await db.games.clear()
    localStorage.clear()
    for (const c of CARDS) await db.cards.put({ id: `TST_${c.Number}`, json: c, fetchedAt: 1 })
  })

  it('offers the upgrade copy as a button naming its Vehicle', async () => {
    render(<SettingsProvider><GameScreen deck={deck} opponentDeck={fillers} onExit={vi.fn()} onHelp={vi.fn()} gameOptions={OPTS} /></SettingsProvider>)
    await waitFor(() => expect(screen.getByTestId('game-board')).toBeInTheDocument())
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /keep hand/i }))
    // Hand: Shuttle, Ace, Ace, Filler...: resource two Fillers, play the Shuttle, then one Ace as a unit.
    await user.click(screen.getByTestId('hand-card-3'))
    await user.click(screen.getByTestId('hand-card-3'))
    await user.click(screen.getByTestId('hand-card-0'))
    await user.click(await screen.findByTestId('hand-card-0'))
    // The other Ace, with Piloting, onto the Shuttle.
    await user.click(await screen.findByRole('button', { name: /play ace pilot as a pilot .* on test shuttle/i }))
    await waitFor(() => expect(document.body.textContent).toMatch(/two copies of Ace Pilot/i))
    await user.click(screen.getByRole('button', { name: /defeat the copy on test shuttle/i }))
    await waitFor(() => expect(screen.queryByText(/two copies of Ace Pilot/i)).not.toBeInTheDocument())
  })
})
