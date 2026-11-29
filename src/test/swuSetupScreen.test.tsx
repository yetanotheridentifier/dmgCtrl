import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SwuSetupScreen from '../components/swuSetupScreen'
import { useBases, Base } from '../hooks/useBases'
import type { FavouriteBase } from '../hooks/useFavourites'
import { makeMatchMediaMock } from './setup'
import { CARD_ASPECT_RATIO, cardGlow } from '../components/swuGameStyles'
import { baseMetaStyle, baseNameStyle } from '../styles/sectionLabel'
import { baseMeta as baseMetaText } from '../utils/baseAspect'

const mockOnFavouriteAdded = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const mockOnFavouriteRemoved = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const mockOnDeckImportSuccess = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const mockOnDeckImportFailure = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('../services/analytics', () => ({
  onFavouriteAdded: mockOnFavouriteAdded,
  onFavouriteRemoved: mockOnFavouriteRemoved,
  onDeckImportSuccess: mockOnDeckImportSuccess,
  onDeckImportFailure: mockOnDeckImportFailure,
  onImageLoadFailed: vi.fn(),
}))

const mockUserSettings = vi.hoisted(() => ({
  useHyperspace: true,
}))
vi.mock('../hooks/useUserSettings', () => ({
  useUserSettings: () => mockUserSettings,
}))

const mockFavourites = vi.hoisted(() => ({
  favourites: [] as FavouriteBase[],
  addFavourite: vi.fn(),
  removeFavourite: vi.fn(),
  clearFavourites: vi.fn(),
}))
vi.mock('../hooks/useFavourites', () => ({
  useFavourites: () => mockFavourites,
}))

vi.mock('../hooks/useBases', () => ({ useBases: vi.fn() }))

function makeBase(set: string, number: string, name: string, aspects: string[], hp = 30, extra: Partial<Base> = {}): Base {
  return {
    set,
    number,
    name,
    subtitle: '',
    hp,
    frontArt: `https://cdn.swu-db.com/images/cards/${set}/${number}.png`,
    frontArtLowRes: null,
    hyperspaceArtHiRes: null,
    hyperspaceArt: null,
    epicAction: '',
    aspects,
    rarity: 'Common',
    ...extra,
  }
}

const catacombs = makeBase('SOR', '026', 'Catacombs of Cadera', ['Aggression'], 30, {
  hyperspaceArtHiRes: 'https://cdn.swu-db.com/images/cards/SOR/292.png',
})
const jediTemple = makeBase('LOF', '021', 'Jedi Temple', ['Command'], 28)
const starlightTemple = makeBase('LOF', '024', 'Starlight Temple', ['Command'], 28)
const templeOfDestruction = makeBase('LOF', '028', 'Temple of Destruction', ['Aggression'], 25)
const lakeCountry = makeBase('JTL', '030', 'Lake Country', [])
const coaxium = makeBase('LAW', '021', 'Coaxium Mine', ['Vigilance'], 27)
const echo = makeBase('IBH', '001', 'Echo Caverns', ['Cunning'], 20)

const mockBases = [catacombs, jediTemple, starlightTemple, templeOfDestruction, lakeCountry, coaxium, echo]

const fav = (b: Base): FavouriteBase => ({
  key: `${b.set}-${b.number}`, set: b.set, name: b.name, hp: b.hp, aspect: b.aspects[0] ?? 'None', cardNumber: parseInt(b.number, 10),
})

// SWUDB deck response: its base, JTL-030, is Lake Country above
const deckFound = {
  deckName: '[dmgCtrl test - Do Not Delete] Unlisted deck',
  base: { defaultExpansionAbbreviation: 'JTL', defaultCardNumber: '030' },
}

let store: Map<string, string>
let deckResponse: () => Promise<unknown>

beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
  })
  deckResponse = () => Promise.resolve({ ok: true, json: () => Promise.resolve(deckFound) })
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => deckResponse()))
  vi.mocked(useBases).mockReturnValue({ bases: mockBases, loading: false, error: null, retry: vi.fn() })
  mockUserSettings.useHyperspace = true
  mockFavourites.favourites = []
  mockFavourites.addFavourite.mockReset()
  mockFavourites.removeFavourite.mockReset()
  mockOnFavouriteAdded.mockClear()
  mockOnFavouriteRemoved.mockClear()
  mockOnDeckImportSuccess.mockClear()
  mockOnDeckImportFailure.mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

type Props = Partial<React.ComponentProps<typeof SwuSetupScreen>>

function renderSetup(props: Props = {}) {
  return render(<SwuSetupScreen onConfirm={vi.fn()} onHelp={vi.fn()} onBack={vi.fn()} onSettings={vi.fn()} {...props} />)
}

// A base kept from an earlier game, as a relaunch finds it.
function keep(base: Base, recent: Base[] = [], matchType = 'casual') {
  store.set('swu_setup', JSON.stringify({
    baseKey: `${base.set}-${base.number}`,
    recentBaseKeys: recent.map(b => `${b.set}-${b.number}`),
    matchType,
  }))
}

// One rule for a base's name, and its set and HP, wherever setup shows them: one line, cut short with …
function expectOneLine(name: HTMLElement, meta: HTMLElement) {
  expect(name.style.fontSize).toBe(baseNameStyle.fontSize)
  expect(meta.style.fontSize).toBe(baseMetaStyle.fontSize)
  for (const el of [name, meta]) expect(el.style).toMatchObject({ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })
}

const baseCard = () => screen.getByTestId('base-card')
const sheet = () => screen.getByRole('dialog', { name: 'Choose your base' })
const group = (name: string) => within(sheet()).getByRole('group', { name })
const tile = (name: string, scope: HTMLElement = sheet()) => within(scope).getByRole('button', { name: new RegExp(`^${name}`) })
const primary = (name: 'Go to game' | 'Go to tournament' | 'Start tournament') => screen.getByRole('button', { name })

describe('SwuSetupScreen: header', () => {
  it('shows the dmgCtrl mark and the game title', () => {
    const { container } = renderSetup()
    expect(screen.getByRole('heading', { level: 1, name: 'Star Wars: Unlimited' })).toBeInTheDocument()
    expect(container.querySelector('img[src$="dmgCtrl-icon-transparent-192.png"]')).toBeInTheDocument()
  })

  it('Back returns to game select', async () => {
    const onBack = vi.fn()
    renderSetup({ onBack })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('More opens Help and Settings, each closing the sheet first', async () => {
    const user = userEvent.setup()
    const onHelp = vi.fn()
    const onSettings = vi.fn()
    renderSetup({ onHelp, onSettings })
    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Help' }))
    expect(onHelp).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Settings' }))
    expect(onSettings).toHaveBeenCalledOnce()
  })

  it('has none of the old dropdowns', () => {
    keep(jediTemple)
    renderSetup()
    expect(screen.queryAllByRole('combobox')).toHaveLength(0)
    expect(screen.queryByText(/Format/)).not.toBeInTheDocument()
  })
})

describe('SwuSetupScreen: your base', () => {
  it('the first time, the card asks you to choose your base, and Go to game is disabled', () => {
    renderSetup()
    expect(within(baseCard()).getByText('Your base')).toBeInTheDocument()
    expect(within(baseCard()).getByRole('button', { name: /Choose your base/ })).toBeInTheDocument()
    expect(primary('Go to game')).toBeDisabled()
  })

  it('Choose your base opens the base sheet', async () => {
    renderSetup()
    await userEvent.setup().click(within(baseCard()).getByRole('button', { name: /Choose your base/ }))
    expect(sheet()).toBeInTheDocument()
  })

  it('a kept base shows its name, set and HP, and Go to game is ready', () => {
    keep(jediTemple)
    renderSetup()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(within(baseCard()).getByText('LOF · 28 HP')).toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
  })

  it('shows the base art, hyperspace when that setting is on', () => {
    keep(catacombs)
    renderSetup()
    expect(within(baseCard()).getByAltText('Catacombs of Cadera')).toHaveAttribute('src', catacombs.hyperspaceArtHiRes)
  })

  it('shows the standard art when hyperspace is off', () => {
    mockUserSettings.useHyperspace = false
    keep(catacombs)
    renderSetup()
    expect(within(baseCard()).getByAltText('Catacombs of Cadera')).toHaveAttribute('src', catacombs.frontArt)
  })

  it('still names the base when its art cannot load', () => {
    keep(jediTemple)
    renderSetup()
    fireEvent.error(within(baseCard()).getByAltText('Jedi Temple'))
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(within(baseCard()).getByText('LOF · 28 HP')).toBeInTheDocument()
  })

  it('Change base opens the base sheet, and Close leaves the base as it was', async () => {
    const user = userEvent.setup()
    keep(jediTemple)
    renderSetup()
    await user.click(within(baseCard()).getByRole('button', { name: 'Change base' }))
    await user.click(within(sheet()).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
  })

  it('Go to game starts a casual game with your base', async () => {
    const onConfirm = vi.fn()
    keep(jediTemple)
    renderSetup({ onConfirm })
    await userEvent.setup().click(primary('Go to game'))
    expect(onConfirm).toHaveBeenCalledWith(jediTemple, 'casual')
  })

  it('says when the card data could not load', () => {
    vi.mocked(useBases).mockReturnValue({ bases: [], loading: false, error: 'Could not load bases', retry: vi.fn() })
    renderSetup()
    expect(screen.getByText('Could not load bases')).toBeInTheDocument()
  })
})

describe('SwuSetupScreen: favourite', () => {
  it('shows the Favourite toggle for your base even with the Favourites setting off', () => {
    keep(jediTemple)
    renderSetup()
    expect(within(baseCard()).getByRole('button', { name: 'Favourite' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('has no Favourite toggle before a base is chosen', () => {
    renderSetup()
    expect(screen.queryByRole('button', { name: 'Favourite' })).not.toBeInTheDocument()
  })

  it('is pressed for a base already in your favourites', () => {
    mockFavourites.favourites = [fav(jediTemple)]
    keep(jediTemple)
    renderSetup()
    expect(within(baseCard()).getByRole('button', { name: 'Favourite' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('adds the base to your favourites', async () => {
    keep(jediTemple)
    renderSetup()
    await userEvent.setup().click(within(baseCard()).getByRole('button', { name: 'Favourite' }))
    expect(mockFavourites.addFavourite).toHaveBeenCalledWith(fav(jediTemple))
    expect(mockOnFavouriteAdded).toHaveBeenCalledWith('LOF-021', 'LOF')
  })

  it('adds an aspectless base with the aspect None', async () => {
    keep(lakeCountry)
    renderSetup()
    await userEvent.setup().click(within(baseCard()).getByRole('button', { name: 'Favourite' }))
    expect(mockFavourites.addFavourite).toHaveBeenCalledWith(expect.objectContaining({ key: 'JTL-030', aspect: 'None' }))
  })

  it('removes a favourite', async () => {
    mockFavourites.favourites = [fav(jediTemple)]
    keep(jediTemple)
    renderSetup()
    await userEvent.setup().click(within(baseCard()).getByRole('button', { name: 'Favourite' }))
    expect(mockFavourites.removeFavourite).toHaveBeenCalledWith('LOF-021')
    expect(mockOnFavouriteRemoved).toHaveBeenCalledWith('LOF-021', 'LOF')
  })
})

describe('SwuSetupScreen: match', () => {
  it('shows Casual and Tournament even with Competitive mode off, Casual the first time', () => {
    renderSetup()
    const match = screen.getByRole('group', { name: 'Match' })
    expect(within(match).getByRole('button', { name: 'Casual' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(match).getByRole('button', { name: 'Tournament' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('Tournament makes the primary Start tournament', async () => {
    keep(jediTemple)
    renderSetup()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tournament' }))
    expect(primary('Start tournament')).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Go to game' })).not.toBeInTheDocument()
  })

  it('Start tournament is disabled until a base is chosen', async () => {
    renderSetup()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tournament' }))
    expect(primary('Start tournament')).toBeDisabled()
  })

  it('with a tournament already under way, the primary is Go to tournament and goes back to it', async () => {
    const onConfirm = vi.fn()
    keep(jediTemple, [], 'tournament')
    renderSetup({ onConfirm, tournamentInProgress: true })
    await userEvent.setup().click(primary('Go to tournament'))
    expect(onConfirm).toHaveBeenCalledWith(jediTemple, 'tournament')
    expect(screen.queryByRole('dialog', { name: 'Start a tournament' })).not.toBeInTheDocument()
  })

  it('is kept for the next visit', async () => {
    const first = renderSetup()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tournament' }))
    first.unmount()
    renderSetup()
    expect(screen.getByRole('button', { name: 'Tournament' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('SwuSetupScreen: start a tournament', () => {
  const startSheet = () => screen.getByRole('dialog', { name: 'Start a tournament' })
  const inSheet = () => within(startSheet())
  const option = (groupName: string, name: string) => within(inSheet().getByRole('group', { name: groupName })).getByRole('button', { name })
  const startRound1 = () => inSheet().getByRole('button', { name: 'Start round 1' })

  async function openStart(base: Base = jediTemple, extra: Record<string, unknown> = {}, props: Props = {}) {
    store.set('swu_setup', JSON.stringify({ baseKey: `${base.set}-${base.number}`, recentBaseKeys: [], matchType: 'tournament', ...extra }))
    const user = userEvent.setup()
    const view = renderSetup(props)
    await user.click(primary('Start tournament'))
    return { user, view }
  }

  it('opens a sheet with your base, Format (Premier), Match (Best of 3) and 5 rounds', async () => {
    await openStart()
    expect(inSheet().getByText('Jedi Temple')).toBeInTheDocument()
    expect(option('Format', 'Premier')).toHaveAttribute('aria-pressed', 'true')
    expect(option('Format', 'Eternal')).toHaveAttribute('aria-pressed', 'false')
    expect(option('Format', 'Limited')).toHaveAttribute('aria-pressed', 'false')
    expect(within(inSheet().getByRole('group', { name: 'Format' })).getAllByRole('button')).toHaveLength(3)
    expect(option('Match', 'Best of 3')).toHaveAttribute('aria-pressed', 'true')
    expect(option('Match', 'Best of 1')).toHaveAttribute('aria-pressed', 'false')
    expect(inSheet().getByText('5')).toBeInTheDocument()
  })

  it('says the choices are fixed once round 1 starts, and only Limited adds the base-change line', async () => {
    const { user } = await openStart()
    const limitedLine = 'In Limited you can change base between games of a match.'
    expect(inSheet().getByText('Fixed once round 1 starts.')).toBeInTheDocument()
    expect(inSheet().queryByText(limitedLine)).not.toBeInTheDocument()
    await user.click(option('Format', 'Limited'))
    expect(inSheet().getByText(limitedLine)).toBeInTheDocument()
    await user.click(option('Format', 'Eternal'))
    expect(inSheet().queryByText(limitedLine)).not.toBeInTheDocument()
    expect(inSheet().queryByText(/X-Wing/)).not.toBeInTheDocument()
  })

  it('Rounds runs from 2 to 16', async () => {
    const { user } = await openStart()
    const fewer = inSheet().getByRole('button', { name: 'Decrease rounds' })
    const more = inSheet().getByRole('button', { name: 'Increase rounds' })
    for (let i = 0; i < 3; i++) await user.click(fewer)
    expect(inSheet().getByText('2')).toBeInTheDocument()
    expect(fewer).toBeDisabled()
    for (let i = 0; i < 14; i++) await user.click(more)
    expect(inSheet().getByText('16')).toBeInTheDocument()
    expect(more).toBeDisabled()
  })

  it('Start round 1 starts the tournament with the choices made and closes the sheet', async () => {
    const onStartTournament = vi.fn()
    const { user } = await openStart(jediTemple, {}, { onStartTournament })
    await user.click(option('Format', 'Eternal'))
    await user.click(option('Match', 'Best of 1'))
    await user.click(inSheet().getByRole('button', { name: 'Increase rounds' }))
    await user.click(startRound1())
    expect(onStartTournament).toHaveBeenCalledWith(jediTemple, { format: 'eternal', playMode: 'bo1', totalRounds: 6 })
    expect(screen.queryByRole('dialog', { name: 'Start a tournament' })).not.toBeInTheDocument()
  })

  it('Cancel closes the sheet without starting', async () => {
    const onStartTournament = vi.fn()
    const { user } = await openStart(jediTemple, {}, { onStartTournament })
    await user.click(inSheet().getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Start a tournament' })).not.toBeInTheDocument()
    expect(onStartTournament).not.toHaveBeenCalled()
  })

  it('remembers the format, across launches too; Match and Rounds start from their defaults', async () => {
    const { user, view } = await openStart()
    await user.click(option('Format', 'Limited'))
    await user.click(option('Match', 'Best of 1'))
    await user.click(inSheet().getByRole('button', { name: 'Cancel' }))
    view.unmount()
    renderSetup()
    await user.click(primary('Start tournament'))
    expect(option('Format', 'Limited')).toHaveAttribute('aria-pressed', 'true')
    expect(option('Match', 'Best of 3')).toHaveAttribute('aria-pressed', 'true')
  })

  it('picks up a format stored before setup kept its own', async () => {
    store.set('pref_format', 'eternal')
    await openStart()
    expect(option('Format', 'Eternal')).toHaveAttribute('aria-pressed', 'true')
  })

  it('a base not legal in the format says so and Start round 1 waits until it is', async () => {
    const { user } = await openStart(catacombs)
    expect(inSheet().getByText('Catacombs of Cadera (SOR) isn’t legal in Premier.')).toBeInTheDocument()
    expect(startRound1()).toBeDisabled()
    await user.click(option('Format', 'Eternal'))
    expect(inSheet().queryByText(/isn’t legal/)).not.toBeInTheDocument()
    expect(startRound1()).toBeEnabled()
  })

  it('Limited rules out a Premier-only set', async () => {
    const { user } = await openStart(echo)
    expect(startRound1()).toBeEnabled()
    await user.click(option('Format', 'Limited'))
    expect(inSheet().getByText('Echo Caverns (IBH) isn’t legal in Limited.')).toBeInTheDocument()
    expect(startRound1()).toBeDisabled()
  })

  it('Change base on the warning opens the base sheet', async () => {
    const { user } = await openStart(catacombs)
    await user.click(inSheet().getByRole('button', { name: 'Change base' }))
    expect(screen.queryByRole('dialog', { name: 'Start a tournament' })).not.toBeInTheDocument()
    expect(sheet()).toBeInTheDocument()
  })
})

describe('SwuSetupScreen: base sheet in a tournament', () => {
  const openSheet = async (format: string) => {
    store.set('swu_setup', JSON.stringify({ recentBaseKeys: [], matchType: 'tournament', format }))
    const user = userEvent.setup()
    renderSetup()
    await user.click(within(baseCard()).getByRole('button', { name: /^Choose your base/ }))
    return user
  }
  const names = (label: string) => within(group(label)).getAllByRole('button').map(b => b.textContent ?? '')

  it('lists only the bases legal in the format: Premier leaves out rotated sets', async () => {
    await openSheet('premier')
    const all = names('All bases')
    expect(all.some(n => n.startsWith('Catacombs of Cadera'))).toBe(false)
    expect(all.some(n => n.startsWith('Echo Caverns'))).toBe(true)
  })

  it('Limited leaves out sets outside the standard ones', async () => {
    await openSheet('limited')
    const all = names('All bases')
    expect(all.some(n => n.startsWith('Echo Caverns'))).toBe(false)
    expect(all.some(n => n.startsWith('Catacombs of Cadera'))).toBe(true)
  })

  it('Eternal lists every base', async () => {
    await openSheet('eternal')
    expect(names('All bases')).toHaveLength(mockBases.length)
  })

  it('the search keeps to legal bases', async () => {
    const user = await openSheet('premier')
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search bases' }), 'Ca')
    const results = names('Results')
    expect(results.some(n => n.startsWith('Catacombs of Cadera'))).toBe(false)
    expect(results.some(n => n.startsWith('Echo Caverns'))).toBe(true)
  })

  it('favourites and recent bases keep to legal ones too', async () => {
    mockFavourites.favourites = [fav(catacombs), fav(jediTemple)]
    store.set('swu_setup', JSON.stringify({ recentBaseKeys: ['SOR-026', 'IBH-001'], matchType: 'tournament', format: 'premier' }))
    const user = userEvent.setup()
    renderSetup()
    await user.click(within(baseCard()).getByRole('button', { name: /^Choose your base/ }))
    expect(names('Favourites').map(n => n.split(' ')[0])).toEqual(['Jedi'])
    expect(names('Recent').map(n => n.split(' ')[0])).toEqual(['Echo'])
  })

  it('a casual game lists every base whatever format is remembered', async () => {
    store.set('swu_setup', JSON.stringify({ recentBaseKeys: [], matchType: 'casual', format: 'premier' }))
    const user = userEvent.setup()
    renderSetup()
    await user.click(within(baseCard()).getByRole('button', { name: /^Choose your base/ }))
    expect(names('All bases')).toHaveLength(mockBases.length)
  })

  it('SWUDB import says when the deck’s base is not legal, and offers no Use this base', async () => {
    deckResponse = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ deckName: 'Old deck', base: { defaultExpansionAbbreviation: 'SOR', defaultCardNumber: '026' } }) })
    const user = await openSheet('premier')
    await user.click(within(sheet()).getByRole('button', { name: 'Paste SWUDB link' }))
    fireEvent.change(within(sheet()).getByLabelText('SWUDB deck link'), { target: { value: 'https://swudb.com/deck/AbCdEf123456' } })
    await user.click(within(sheet()).getByRole('button', { name: 'Load' }))
    await waitFor(() => expect(within(sheet()).getByRole('alert')).toHaveTextContent('Catacombs of Cadera (SOR) isn’t legal in Premier.'))
    expect(within(sheet()).queryByRole('button', { name: 'Use this base' })).not.toBeInTheDocument()
  })
})

describe('SwuSetupScreen: base sheet', () => {
  const openSheet = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(baseCard()).getByRole('button', { name: /Choose your base|Change base/ }))
  }

  it('choosing a tile sets the base and closes the sheet', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    await user.click(tile('Jedi Temple'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
  })

  it('the base chosen is kept across launches', async () => {
    const user = userEvent.setup()
    const first = renderSetup()
    await openSheet(user)
    await user.click(tile('Jedi Temple'))
    first.unmount()
    renderSetup()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
  })

  it('a tile shows the base name, set and HP, and its aspect icon', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    const t = tile('Jedi Temple')
    expect(t).toHaveTextContent('LOF · 28 HP')
    expect(t.querySelector('img[src$="command.png"]')).toBeInTheDocument()
  })

  it('with no favourites or recent bases yet, lists every base', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    const all = group('All bases')
    for (const b of mockBases) expect(tile(b.name, all)).toBeInTheDocument()
  })

  it('shows favourites first, then recent bases without repeating a favourite', async () => {
    const user = userEvent.setup()
    mockFavourites.favourites = [fav(jediTemple), fav(coaxium)]
    keep(echo, [echo, jediTemple, catacombs])
    renderSetup()
    await openSheet(user)
    const favourites = group('Favourites')
    const recent = group('Recent')
    expect(within(favourites).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringContaining('Jedi Temple'), expect.stringContaining('Coaxium Mine'),
    ])
    expect(within(recent).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringContaining('Echo Caverns'), expect.stringContaining('Catacombs of Cadera'),
    ])
    expect(favourites.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(sheet()).queryByRole('group', { name: 'All bases' })).not.toBeInTheDocument()
  })

  it('a favourite no longer in the card data is left out', async () => {
    const user = userEvent.setup()
    mockFavourites.favourites = [fav(jediTemple), { key: 'XYZ-999', set: 'XYZ', name: 'Gone Base', hp: 30, aspect: 'None', cardNumber: 999 }]
    renderSetup()
    await openSheet(user)
    expect(within(group('Favourites')).getAllByRole('button')).toHaveLength(1)
  })

  it('marks the current base', async () => {
    const user = userEvent.setup()
    keep(jediTemple, [jediTemple, echo])
    renderSetup()
    await openSheet(user)
    expect(tile('Jedi Temple')).toHaveAttribute('aria-pressed', 'true')
    expect(tile('Echo Caverns')).toHaveAttribute('aria-pressed', 'false')
  })

  it('Go to game adds the base to recent', async () => {
    const user = userEvent.setup()
    keep(catacombs)
    const first = renderSetup()
    await user.click(primary('Go to game'))
    first.unmount()
    renderSetup()
    await openSheet(user)
    expect(tile('Catacombs of Cadera', group('Recent'))).toBeInTheDocument()
  })

  it('searches every base by name', async () => {
    const user = userEvent.setup()
    mockFavourites.favourites = [fav(coaxium)]
    renderSetup()
    await openSheet(user)
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search bases' }), 'temple')
    const results = group('Results')
    expect(within(results).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringContaining('Jedi Temple'), expect.stringContaining('Starlight Temple'), expect.stringContaining('Temple of Destruction'),
    ])
    expect(within(sheet()).getByText('3 bases · “temple”')).toBeInTheDocument()
    expect(within(sheet()).queryByRole('group', { name: 'Favourites' })).not.toBeInTheDocument()
  })

  it('filters by an aspect, combined with the search, and tapping it again clears it', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search bases' }), 'temple')
    const command = within(sheet()).getByRole('button', { name: 'Command' })
    await user.click(command)
    expect(command).toHaveAttribute('aria-pressed', 'true')
    expect(within(group('Results')).getAllByRole('button')).toHaveLength(2)
    expect(within(sheet()).getByText('2 bases · Command · “temple”')).toBeInTheDocument()
    await user.click(command)
    expect(command).toHaveAttribute('aria-pressed', 'false')
    expect(within(group('Results')).getAllByRole('button')).toHaveLength(3)
  })

  it('an aspect alone lists every base of that aspect', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    await user.click(within(sheet()).getByRole('button', { name: 'Aggression' }))
    expect(within(group('Results')).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringContaining('Catacombs of Cadera'), expect.stringContaining('Temple of Destruction'),
    ])
    expect(within(sheet()).getByText('2 bases · Aggression')).toBeInTheDocument()
  })

  it('picking a second aspect replaces the first', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    await user.click(within(sheet()).getByRole('button', { name: 'Aggression' }))
    await user.click(within(sheet()).getByRole('button', { name: 'Cunning' }))
    expect(within(sheet()).getByRole('button', { name: 'Aggression' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(group('Results')).getAllByRole('button')).toHaveLength(1)
  })

  it('says when nothing matches', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search bases' }), 'zzz')
    expect(within(sheet()).getByText('0 bases · “zzz”')).toBeInTheDocument()
  })

  it('opens afresh: the search from last time is cleared', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openSheet(user)
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search bases' }), 'temple')
    await user.click(within(sheet()).getByRole('button', { name: 'Close' }))
    await openSheet(user)
    expect(within(sheet()).getByRole('searchbox', { name: 'Search bases' })).toHaveValue('')
  })

  it('the sheet fills the screen in landscape and comes from the bottom in portrait', async () => {
    const user = userEvent.setup()
    const first = renderSetup()
    await openSheet(user)
    expect(sheet()).toHaveAttribute('data-placement', 'full')
    first.unmount()
    makeMatchMediaMock(true)
    renderSetup()
    await openSheet(user)
    expect(sheet()).toHaveAttribute('data-placement', 'bottom')
  })
})

describe('SwuSetupScreen: SWUDB link', () => {
  const openImport = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(baseCard()).getByRole('button', { name: /Choose your base|Change base/ }))
    await user.click(within(sheet()).getByRole('button', { name: 'Paste SWUDB link' }))
  }
  const linkInput = () => within(sheet()).getByLabelText('SWUDB deck link')
  const enter = (text: string) => fireEvent.change(linkInput(), { target: { value: text } })
  const load = () => within(sheet()).getByRole('button', { name: /^(Load|\.\.\.)$/ })

  it('Load is disabled until a deck link is entered', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    expect(load()).toBeDisabled()
    enter('https://swudb.com/deck/AbCdEf123456')
    expect(load()).toBeEnabled()
  })

  it('an edit link is accepted', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/edit/AbCdEf123456')
    expect(load()).toBeEnabled()
    expect(within(sheet()).queryByText('Invalid deck URL')).not.toBeInTheDocument()
  })

  it('a link that is not a deck says so', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://example.com/not-a-deck')
    expect(within(sheet()).getByText('Invalid deck URL')).toBeInTheDocument()
    expect(load()).toBeDisabled()
  })

  it('focusing the link again clears the error but keeps the text', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://example.com/not-a-deck')
    fireEvent.focus(linkInput())
    expect(within(sheet()).queryByText('Invalid deck URL')).not.toBeInTheDocument()
    expect(linkInput()).toHaveValue('https://example.com/not-a-deck')
  })

  it('shows the deck and its base; Use this base sets it and closes the sheet', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/ILRtEGjuCQY')
    await user.click(load())
    await waitFor(() => expect(within(sheet()).getByText(deckFound.deckName)).toBeInTheDocument())
    expect(within(sheet()).getByText('Deck found · its base:')).toBeInTheDocument()
    expect(tile('Lake Country')).toBeInTheDocument()
    await user.click(within(sheet()).getByRole('button', { name: 'Use this base' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(within(baseCard()).getByText('Lake Country')).toBeInTheDocument()
    expect(mockOnDeckImportSuccess).toHaveBeenCalledWith('JTL-030', 'JTL')
  })

  it('the base is not changed until Use this base', async () => {
    const user = userEvent.setup()
    keep(jediTemple)
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/ILRtEGjuCQY')
    await user.click(load())
    await waitFor(() => expect(within(sheet()).getByText(deckFound.deckName)).toBeInTheDocument())
    await user.click(within(sheet()).getByRole('button', { name: 'Close' }))
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
  })

  it('Load shows ... while the deck loads', async () => {
    deckResponse = () => new Promise(() => {})
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/ILRtEGjuCQY')
    await user.click(load())
    expect(load()).toHaveTextContent('...')
  })

  it('a private deck says the deck is not accessible', async () => {
    deckResponse = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) })
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/ILRtEGjuCQY')
    await user.click(load())
    await waitFor(() => expect(within(sheet()).getByText('Deck not accessible')).toBeInTheDocument())
    expect(within(sheet()).queryByRole('button', { name: 'Use this base' })).not.toBeInTheDocument()
    expect(mockOnDeckImportFailure).toHaveBeenCalledWith('deck_not_accessible')
  })

  it('a deck whose base is not in the card data says so', async () => {
    deckResponse = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ...deckFound, base: { defaultExpansionAbbreviation: 'XYZ', defaultCardNumber: '999' } }) })
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/ILRtEGjuCQY')
    await user.click(load())
    await waitFor(() => expect(within(sheet()).getByText('Base not recognised')).toBeInTheDocument())
    expect(within(sheet()).getByText(deckFound.deckName)).toBeInTheDocument()
    expect(within(sheet()).queryByRole('button', { name: 'Use this base' })).not.toBeInTheDocument()
    expect(mockOnDeckImportFailure).toHaveBeenCalledWith('base_not_recognised')
  })

  it('changing the link after a load clears the deck', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    enter('https://swudb.com/deck/ILRtEGjuCQY')
    await user.click(load())
    await waitFor(() => expect(within(sheet()).getByText(deckFound.deckName)).toBeInTheDocument())
    enter('https://swudb.com/deck/Other123')
    expect(within(sheet()).queryByText(deckFound.deckName)).not.toBeInTheDocument()
    expect(within(sheet()).queryByRole('button', { name: 'Use this base' })).not.toBeInTheDocument()
  })

  it('Search instead goes back to the search', async () => {
    const user = userEvent.setup()
    renderSetup()
    await openImport(user)
    await user.click(within(sheet()).getByRole('button', { name: 'Search instead' }))
    expect(within(sheet()).getByRole('searchbox', { name: 'Search bases' })).toBeInTheDocument()
  })
})

describe('SwuSetupScreen: mode', () => {
  const mode = () => screen.getByRole('group', { name: 'Mode' })

  it('offers 1 player, 2 players and Twin Suns, 1 player the first time', () => {
    renderSetup()
    expect(within(mode()).getAllByRole('button')).toEqual(['1 player', '2 players', 'Twin Suns'].map(name => within(mode()).getByRole('button', { name })))
    expect(within(mode()).getByRole('button', { name: '1 player' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('1 player shows your base only', () => {
    keep(jediTemple)
    renderSetup()
    expect(screen.queryByTestId('their-base-card')).not.toBeInTheDocument()
  })

  it('is kept for the next visit', async () => {
    const first = renderSetup()
    await userEvent.setup().click(screen.getByRole('button', { name: '2 players' }))
    first.unmount()
    renderSetup()
    expect(within(mode()).getByRole('button', { name: '2 players' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('SwuSetupScreen: their base', () => {
  const theirCard = () => screen.getByTestId('their-base-card')
  const theirSheet = () => screen.getByRole('dialog', { name: 'Choose their base' })
  const key = (b: Base) => `${b.set}-${b.number}`

  // Two players, with your base and theirs as an earlier visit left them.
  function keep2p(base: Base | null, extra: Record<string, unknown> = {}) {
    store.set('swu_setup', JSON.stringify({
      ...(base ? { baseKey: key(base) } : {}),
      recentBaseKeys: [],
      matchType: 'casual',
      mode: '2p',
      ...extra,
    }))
  }

  it('with no base for them, the card asks you to choose it and Go to game waits for it', () => {
    keep2p(jediTemple)
    renderSetup()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(within(theirCard()).getByText('Their base')).toBeInTheDocument()
    expect(within(theirCard()).getByRole('button', { name: /Choose their base/ })).toBeInTheDocument()
    expect(primary('Go to game')).toBeDisabled()
    expect(screen.getByText('Choose their base to start.')).toBeInTheDocument()
  })

  it('Choose their base opens the base sheet for them; a tile sets their base, not yours', async () => {
    const user = userEvent.setup()
    keep2p(jediTemple)
    renderSetup()
    await user.click(within(theirCard()).getByRole('button', { name: /Choose their base/ }))
    await user.click(tile('Catacombs of Cadera', theirSheet()))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(within(theirCard()).getByText('Catacombs of Cadera')).toBeInTheDocument()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
    expect(screen.queryByText('Choose their base to start.')).not.toBeInTheDocument()
  })

  it('shows their base with its name, set and HP, a Change base and no Favourite toggle', () => {
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    renderSetup()
    expect(within(theirCard()).getByText('Catacombs of Cadera')).toBeInTheDocument()
    expect(within(theirCard()).getByText('SOR · 30 HP')).toBeInTheDocument()
    expect(within(theirCard()).getByRole('button', { name: 'Change base' })).toBeInTheDocument()
    expect(within(theirCard()).queryByRole('button', { name: /Favourite/ })).not.toBeInTheDocument()
  })

  it('Change base on their card marks their base in the sheet', async () => {
    const user = userEvent.setup()
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    renderSetup()
    await user.click(within(theirCard()).getByRole('button', { name: 'Change base' }))
    await user.type(within(theirSheet()).getByRole('searchbox'), 'cadera')
    expect(tile('Catacombs of Cadera', theirSheet())).toHaveAttribute('aria-pressed', 'true')
  })

  it('Go to game passes both bases', async () => {
    const onConfirm = vi.fn()
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    renderSetup({ onConfirm })
    await userEvent.setup().click(primary('Go to game'))
    expect(onConfirm).toHaveBeenCalledWith(jediTemple, 'casual', catacombs)
  })

  it('their base is kept from the last 2-player game and says so', async () => {
    const user = userEvent.setup()
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    const first = renderSetup()
    expect(within(theirCard()).queryByText('Same as last game')).not.toBeInTheDocument()
    await user.click(primary('Go to game'))
    first.unmount()
    renderSetup()
    expect(within(theirCard()).getByText('Catacombs of Cadera')).toBeInTheDocument()
    expect(within(theirCard()).getByText('Same as last game')).toBeInTheDocument()
  })

  it('their base does not enter your recent bases', async () => {
    const user = userEvent.setup()
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    const first = renderSetup()
    await user.click(primary('Go to game'))
    first.unmount()
    renderSetup()
    await user.click(within(theirCard()).getByRole('button', { name: 'Change base' }))
    expect(within(within(theirSheet()).getByRole('group', { name: 'Recent' })).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringMatching(/^Jedi Temple/),
    ])
  })

  it('outside a tournament the sheet lists every base for them', async () => {
    const user = userEvent.setup()
    keep2p(jediTemple, { format: 'premier' })
    renderSetup()
    await user.click(within(theirCard()).getByRole('button', { name: /Choose their base/ }))
    await user.type(within(theirSheet()).getByRole('searchbox'), 'cadera')
    expect(tile('Catacombs of Cadera', theirSheet())).toBeInTheDocument()
  })

  it('in a tournament the sheet lists only the bases legal in its format for them too', async () => {
    const user = userEvent.setup()
    keep2p(jediTemple, { matchType: 'tournament', format: 'premier' })
    renderSetup()
    await user.click(within(theirCard()).getByRole('button', { name: /Choose their base/ }))
    const listed = within(within(theirSheet()).getByRole('group', { name: 'All bases' })).getAllByRole('button').map(b => b.textContent ?? '')
    expect(listed.some(n => n.startsWith('Echo Caverns'))).toBe(true)
    expect(listed.some(n => n.startsWith('Catacombs of Cadera'))).toBe(false)
  })

  it('Start tournament waits for their base too', async () => {
    keep2p(jediTemple, { matchType: 'tournament' })
    renderSetup()
    expect(primary('Start tournament')).toBeDisabled()
    expect(screen.getByText('Choose their base to start.')).toBeInTheDocument()
  })

  it('back to 1 player hides their base and Go to game is ready with yours alone', async () => {
    keep2p(jediTemple)
    renderSetup()
    await userEvent.setup().click(screen.getByRole('button', { name: '1 player' }))
    expect(screen.queryByTestId('their-base-card')).not.toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
  })

  it('in portrait shows both cards, Mode, Match and the primary', () => {
    makeMatchMediaMock(true)
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    renderSetup()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(within(theirCard()).getByText('Catacombs of Cadera')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Mode' })).toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
  })

  // The two cards share the height, so each card's art sits beside its name and Change base rather than
  // over them: the art takes the card's full height, larger than it could be above a row of its own.
  it('in portrait each card puts its art beside the name and Change base', () => {
    makeMatchMediaMock(true)
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    renderSetup()
    for (const [card, name] of [[baseCard(), 'Jedi Temple'], [theirCard(), 'Catacombs of Cadera']] as const) {
      const body = within(card).getByTestId('base-body')
      expect(body).toHaveStyle({ flexDirection: 'row' })
      expect(within(body).getByText(name)).toBeInTheDocument()
      expect(within(body).getByRole('button', { name: 'Change base' })).toBeInTheDocument()
    }
  })

  it('in portrait and landscape each name, and its set and HP, is one line ending in … when too long', () => {
    for (const portrait of [true, false]) {
      makeMatchMediaMock(portrait)
      keep2p(jediTemple, { theirBaseKey: key(catacombs) })
      const { unmount } = renderSetup()
      for (const [card, b] of [[baseCard(), jediTemple], [theirCard(), catacombs]] as const) {
        expectOneLine(within(card).getByText(b.name), within(card).getByText(baseMetaText(b)))
      }
      unmount()
    }
  })

  // A frame that took its space's shape cropped the art: 2 players in portrait drew a near-square frame
  // (186x181 on an iPhone 15 Pro) and showed 74% of the card's width.
  it('in 1 and 2 players, portrait and landscape, the art\'s frame keeps the card\'s shape, so the art is never cropped', () => {
    for (const [portrait, twoPlayers] of [[true, true], [false, true], [true, false], [false, false]]) {
      makeMatchMediaMock(portrait)
      if (twoPlayers) keep2p(jediTemple, { theirBaseKey: key(catacombs) })
      else keep(jediTemple)
      const { unmount } = renderSetup()
      const frame = within(baseCard()).getByAltText('Jedi Temple').parentElement as HTMLElement
      expect(frame.style.aspectRatio, `portrait ${portrait}, 2 players ${twoPlayers}`).toBe('1560 / 1120')
      expect(frame.style.flex, `portrait ${portrait}, 2 players ${twoPlayers}`).toBe('')
      unmount()
    }
  })

  it('in landscape, and with 1 player, the art stays above the name', () => {
    keep2p(jediTemple, { theirBaseKey: key(catacombs) })
    const { unmount } = renderSetup()
    expect(within(baseCard()).getByTestId('base-body')).toHaveStyle({ flexDirection: 'column' })
    unmount()
    makeMatchMediaMock(true)
    keep(jediTemple)
    renderSetup()
    expect(within(baseCard()).getByTestId('base-body')).toHaveStyle({ flexDirection: 'column' })
  })
})

describe('SwuSetupScreen: Twin Suns', () => {
  const key = (b: Base) => `${b.set}-${b.number}`
  const grid = () => screen.getByRole('group', { name: 'Bases' })
  const opponentSheet = () => screen.getByRole('dialog', { name: 'Opponent’s base' })
  const seatButton = (name: string | RegExp) => within(grid()).getByRole('button', { name })

  // Twin Suns, with your base and the seats as an earlier visit left them.
  function keepTwinSuns(base: Base | null, seats: (Base | null)[] = [null, null, null], extra: Record<string, unknown> = {}) {
    store.set('swu_setup', JSON.stringify({
      ...(base ? { baseKey: key(base) } : {}),
      recentBaseKeys: [],
      matchType: 'casual',
      mode: 'twin-suns',
      seatKeys: seats.map(b => b ? key(b) : null),
      ...extra,
    }))
  }

  it('is the third Mode', async () => {
    keep(jediTemple)
    renderSetup()
    const mode = screen.getByRole('group', { name: 'Mode' })
    expect(within(mode).getAllByRole('button')).toEqual(['1 player', '2 players', 'Twin Suns'].map(name => within(mode).getByRole('button', { name })))
    await userEvent.setup().click(within(mode).getByRole('button', { name: 'Twin Suns' }))
    expect(grid()).toBeInTheDocument()
    expect(screen.queryByTestId('base-card')).not.toBeInTheDocument()
  })

  // The grid is the table seen from where you hold the phone, read in order: top row, then bottom.
  it('the grid has your base bottom right and Add base in the other three cells', () => {
    keepTwinSuns(jediTemple)
    renderSetup()
    expect(within(grid()).getAllByRole('button', { name: /^(Your base|Add base)/ }).map(b => b.getAttribute('aria-label'))).toEqual([
      'Add base, top left',
      'Add base, top right',
      'Add base, bottom left',
      'Your base: Jedi Temple',
    ])
    expect(within(grid()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(within(grid()).getByText('LOF · 28 HP')).toBeInTheDocument()
    expect(within(grid()).getAllByText('Add base')).toHaveLength(3)
  })

  // The whole card, fitted inside the tile, with the label above it and the name below: no crop of
  // the card's own title bar or rules text shows behind them.
  it('each base shows its whole card fitted between its label and its name, not cropped behind them', () => {
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    for (const [name, b] of [['Your base: Jedi Temple', jediTemple], ['Opponent, bottom left: Catacombs of Cadera', catacombs]] as const) {
      const tile = seatButton(name)
      expect(tile.style.background).not.toMatch(/url\(/)
      const card = tile.querySelector('img[data-card]') as HTMLImageElement
      expect(card).toHaveStyle({ objectFit: 'contain' })
      // Pinned to the frame's edges, as in 1 and 2 players: an image sized by a percentage of the
      // frame's height, a height its aspect ratio gives it, sat low in the frame on the phone.
      expect(card.style).toMatchObject({ position: 'absolute', width: '100%', height: '100%' })
      expect(card.style.getPropertyValue('inset')).toMatch(/^0(px)?$/)
      const parts = [...tile.children]
      expect(parts.indexOf(within(tile).getByText(name.startsWith('Your') ? 'Your base' : 'Opponent'))).toBeLessThan(parts.findIndex(p => p.contains(card)))
      expect(parts.findIndex(p => p.contains(card))).toBeLessThan(parts.findIndex(p => p.contains(within(tile).getByText(b.name))))
    }
  })

  const cardIn = (name: string) => seatButton(name).querySelector('img[data-card]') as HTMLImageElement

  it('shows the hyperspace art when that setting is on, and the standard art where a base has none', () => {
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    expect(cardIn('Opponent, bottom left: Catacombs of Cadera').src).toBe(catacombs.hyperspaceArtHiRes)
    expect(cardIn('Your base: Jedi Temple').src).toBe(jediTemple.frontArt)
  })

  it('shows the standard art when hyperspace is off', () => {
    mockUserSettings.useHyperspace = false
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    expect(cardIn('Opponent, bottom left: Catacombs of Cadera').src).toBe(catacombs.frontArt)
  })

  it('falls back to the standard art when the hyperspace image fails', () => {
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    fireEvent.error(cardIn('Opponent, bottom left: Catacombs of Cadera'))
    expect(cardIn('Opponent, bottom left: Catacombs of Cadera').src).toBe(catacombs.frontArt)
  })

  // Security Complex's hi-res hyperspace image is stored on its side: turned upright, still the whole card.
  it('turns a hyperspace image stored on its side upright, still fitted whole', () => {
    const securityComplex = makeBase('SOR', '019', 'Security Complex', ['Vigilance'], 25, {
      hyperspaceArtHiRes: 'https://cdn.swu-db.com/images/cards/SOR/285.png',
    })
    vi.mocked(useBases).mockReturnValue({ bases: [...mockBases, securityComplex], loading: false, error: null, retry: vi.fn() })
    keepTwinSuns(securityComplex, [catacombs, null, null])
    renderSetup()
    const card = cardIn('Your base: Security Complex')
    expect(card.src).toBe(securityComplex.hyperspaceArtHiRes)
    expect(card.style.transform).toMatch(/rotate\(90deg\)/)
    expect(card).toHaveStyle({ objectFit: 'contain' })
    expect(cardIn('Opponent, bottom left: Catacombs of Cadera').style.transform).not.toMatch(/rotate/)
  })

  // One frame for a base wherever setup draws it: Twin Suns' cards look like 1 and 2 players'.
  it('each card has the same frame as in 1 and 2 players: a 2px accent border and its glow', () => {
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    for (const name of ['Your base: Jedi Temple', 'Opponent, bottom left: Catacombs of Cadera']) {
      const tile = seatButton(name)
      const frame = within(tile).getByTestId('card-frame')
      expect(frame).toContainElement(tile.querySelector('img[data-card]') as HTMLElement)
      expect(frame.style).toMatchObject({ borderWidth: '2px', borderStyle: 'solid', borderColor: 'var(--color-accent)', boxShadow: cardGlow() })
      // As a number: jsdom serializes the ratio to 6 significant figures.
      expect(frame.style.aspectRatio).toMatch(/ \/ 1$/)
      expect(parseFloat(frame.style.aspectRatio)).toBeCloseTo(CARD_ASPECT_RATIO, 5)
    }
  })

  it('each name, and its set and HP, is one line ending in … when too long, in portrait and landscape', () => {
    for (const portrait of [true, false]) {
      makeMatchMediaMock(portrait)
      keepTwinSuns(jediTemple, [catacombs, null, null])
      const { unmount } = renderSetup()
      for (const [name, b] of [['Your base: Jedi Temple', jediTemple], ['Opponent, bottom left: Catacombs of Cadera', catacombs]] as const) {
        const tile = seatButton(name)
        expectOneLine(within(tile).getByText(b.name), within(tile).getByText(baseMetaText(b)))
      }
      unmount()
    }
  })

  it('1 player’s name, and its set and HP, follow the same rule', () => {
    for (const portrait of [true, false]) {
      makeMatchMediaMock(portrait)
      keep(jediTemple)
      const { unmount } = renderSetup()
      expectOneLine(within(baseCard()).getByText('Jedi Temple'), within(baseCard()).getByText(baseMetaText(jediTemple)))
      unmount()
    }
  })

  it('1 player’s card has that frame too', () => {
    keep(jediTemple)
    renderSetup()
    const art = within(screen.getByTestId('base-card')).getByRole('img', { name: 'Jedi Temple' })
    fireEvent.load(art)
    const frame = art.parentElement as HTMLElement
    expect(frame.style).toMatchObject({ borderWidth: '2px', borderStyle: 'solid', borderColor: 'var(--color-accent)', boxShadow: cardGlow() })
  })

  it('with only your base, Go to game is disabled and the hint says what Twin Suns needs', () => {
    keepTwinSuns(jediTemple)
    renderSetup()
    expect(primary('Go to game')).toBeDisabled()
    expect(screen.getByText('Twin Suns is for 3 or 4 players on this device. Add a base where each opponent sits; at least 2.')).toBeInTheDocument()
  })

  it('with one opponent, the hint says one more base is needed', () => {
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    expect(primary('Go to game')).toBeDisabled()
    expect(screen.getByText('2 players. Add 1 more base to play.')).toBeInTheDocument()
  })

  it('with three bases Go to game is ready and the hint offers a fourth', () => {
    keepTwinSuns(jediTemple, [null, catacombs, echo])
    renderSetup()
    expect(primary('Go to game')).toBeEnabled()
    expect(screen.getByText('3 players. Add a fourth, or go.')).toBeInTheDocument()
  })

  it('with four bases the hint says each keeps its place', () => {
    keepTwinSuns(jediTemple, [catacombs, echo, coaxium])
    renderSetup()
    expect(primary('Go to game')).toBeEnabled()
    expect(screen.getByText('4 players. Tap a base to change or remove it; it keeps its place.')).toBeInTheDocument()
  })

  it('without your base, the bottom right cell asks for it and Go to game waits', () => {
    keepTwinSuns(null, [catacombs, echo, coaxium])
    renderSetup()
    expect(seatButton('Choose your base')).toBeInTheDocument()
    expect(primary('Go to game')).toBeDisabled()
    expect(screen.getByText('Choose your base to start.')).toBeInTheDocument()
  })

  it('Add base opens the opponent sheet, and the base goes in that cell', async () => {
    const user = userEvent.setup()
    keepTwinSuns(jediTemple)
    renderSetup()
    await user.click(seatButton('Add base, top right'))
    expect(within(opponentSheet()).queryByRole('button', { name: 'Remove base' })).not.toBeInTheDocument()
    await user.type(within(opponentSheet()).getByRole('searchbox'), 'cadera')
    await user.click(tile('Catacombs of Cadera', opponentSheet()))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(seatButton('Opponent, top right: Catacombs of Cadera')).toBeInTheDocument()
    expect(seatButton('Add base, bottom left')).toBeInTheDocument()
    expect(seatButton('Add base, top left')).toBeInTheDocument()
  })

  it('tapping an opponent opens the sheet with its base marked; a new base keeps the cell', async () => {
    const user = userEvent.setup()
    keepTwinSuns(jediTemple, [catacombs, echo, null])
    renderSetup()
    await user.click(seatButton('Opponent, bottom left: Catacombs of Cadera'))
    await user.type(within(opponentSheet()).getByRole('searchbox'), 'cadera')
    expect(tile('Catacombs of Cadera', opponentSheet())).toHaveAttribute('aria-pressed', 'true')
    await user.clear(within(opponentSheet()).getByRole('searchbox'))
    await user.type(within(opponentSheet()).getByRole('searchbox'), 'coaxium')
    await user.click(tile('Coaxium Mine', opponentSheet()))
    expect(seatButton('Opponent, bottom left: Coaxium Mine')).toBeInTheDocument()
    expect(seatButton('Opponent, top right: Echo Caverns')).toBeInTheDocument()
  })

  it('Remove base returns that cell to Add base and moves nothing else', async () => {
    const user = userEvent.setup()
    keepTwinSuns(jediTemple, [catacombs, echo, coaxium])
    renderSetup()
    await user.click(seatButton('Opponent, bottom left: Catacombs of Cadera'))
    await user.click(within(opponentSheet()).getByRole('button', { name: 'Remove base' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(seatButton('Add base, bottom left')).toBeInTheDocument()
    expect(seatButton('Opponent, top right: Echo Caverns')).toBeInTheDocument()
    expect(seatButton('Opponent, top left: Coaxium Mine')).toBeInTheDocument()
  })

  it('tapping your base opens your own base sheet', async () => {
    const user = userEvent.setup()
    keepTwinSuns(jediTemple)
    renderSetup()
    await user.click(seatButton('Your base: Jedi Temple'))
    await user.click(tile('Echo Caverns'))
    expect(seatButton('Your base: Echo Caverns')).toBeInTheDocument()
  })

  it('your base carries the Favourite star; opponents have none', async () => {
    const user = userEvent.setup()
    keepTwinSuns(jediTemple, [catacombs, null, null])
    renderSetup()
    const star = within(grid()).getByRole('button', { name: 'Favourite' })
    expect(star).toHaveAttribute('aria-pressed', 'false')
    expect(within(grid()).getAllByRole('button', { name: 'Favourite' })).toHaveLength(1)
    await user.click(star)
    expect(mockFavourites.addFavourite).toHaveBeenCalledWith(expect.objectContaining({ key: 'LOF-021' }))
  })

  it('the opponent sheet lists bases used for other players, not your favourites or your recent bases', async () => {
    const user = userEvent.setup()
    mockFavourites.favourites = [fav(starlightTemple)]
    keepTwinSuns(jediTemple, [null, null, null], {
      recentBaseKeys: [key(templeOfDestruction)],
      otherRecentBaseKeys: [key(echo), key(coaxium)],
    })
    renderSetup()
    await user.click(seatButton('Add base, bottom left'))
    const used = within(opponentSheet()).getByRole('group', { name: 'Used for other players before' })
    expect(within(used).getAllByRole('button').map(b => b.textContent)).toEqual([
      expect.stringMatching(/^Echo Caverns/),
      expect.stringMatching(/^Coaxium Mine/),
    ])
    expect(within(opponentSheet()).queryByRole('group', { name: 'Favourites' })).not.toBeInTheDocument()
    expect(within(opponentSheet()).queryByRole('group', { name: 'Recent' })).not.toBeInTheDocument()
  })

  it("Go to game passes your base and every cell; opponents' bases stay out of your recent bases", async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    keepTwinSuns(jediTemple, [catacombs, null, echo])
    const first = renderSetup({ onConfirm })
    await user.click(primary('Go to game'))
    expect(onConfirm).toHaveBeenCalledWith(jediTemple, 'casual', undefined, [catacombs, null, echo])
    first.unmount()
    renderSetup()
    await user.click(seatButton('Your base: Jedi Temple'))
    expect(within(group('Recent')).getAllByRole('button').map(b => b.textContent)).toEqual([expect.stringMatching(/^Jedi Temple/)])
  })

  it('keeps the bases in their cells for the next visit', async () => {
    const user = userEvent.setup()
    keepTwinSuns(jediTemple)
    const first = renderSetup()
    await user.click(seatButton('Add base, top left'))
    await user.type(within(opponentSheet()).getByRole('searchbox'), 'echo')
    await user.click(tile('Echo Caverns', opponentSheet()))
    first.unmount()
    renderSetup()
    expect(seatButton('Opponent, top left: Echo Caverns')).toBeInTheDocument()
    expect(seatButton('Add base, bottom left')).toBeInTheDocument()
  })

  it('in portrait shows the grid, Mode, Match, the hint and the primary', () => {
    makeMatchMediaMock(true)
    keepTwinSuns(jediTemple, [catacombs, null, echo])
    renderSetup()
    expect(seatButton('Your base: Jedi Temple')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Mode' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Match' })).toBeInTheDocument()
    expect(screen.getByText('3 players. Add a fourth, or go.')).toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
  })
})

describe('SwuSetupScreen: portrait', () => {
  it('shows the same card, Match and primary', () => {
    makeMatchMediaMock(true)
    keep(jediTemple)
    renderSetup()
    expect(within(baseCard()).getByText('Jedi Temple')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Match' })).toBeInTheDocument()
    expect(primary('Go to game')).toBeEnabled()
  })
})
