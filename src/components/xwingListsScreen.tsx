import { useState } from 'react'
import { useOrientation } from '../hooks/useOrientation'
import { useXwingLists } from '../hooks/useXwingLists'
import type { XwingList } from '../hooks/useXwingLists'
import AppScreenLayout from './layout/appScreenLayout'
import { BackIcon, HelpIcon } from './icons'
import { Button, IconButton } from './shared/controls'
import { useHoldsUpdate } from './shared/updateHold'
import { FactionIcon } from './factionIcon'
import { FIELD_STYLE } from '../styles/field'
import XwingListBuilder from './xwingListBuilder'
import type { BuilderStart } from './xwingListBuilder'
import { XwingSaveListSheet } from './xwingSaveListSheet'
import { xwaPilots } from '../data/xwaCards'
import { parseXwsText } from '../utils/parseXwsText'
import type { XwingPilot } from '../utils/parseXwsText'
import { displayPilots } from '../utils/displayPilots'
import { listDetail, pilotSummary } from '../utils/xwingListInfo'
import { atCurrentCost, listProblems, pointsCheck } from '../utils/xwingListRules'

interface Props {
  onBack: () => void
  onHelp: () => void
  // Opened from setup's Import XWS: start at the paste box, and Back leaves the screen.
  startWith?: 'import'
}

type Mode = { kind: 'lists' } | { kind: 'import' } | { kind: 'build'; editing?: XwingList; start?: BuilderStart }

type Checked =
  | { ok: false }
  | { ok: true; pilots: XwingPilot[]; faction: string | undefined; name: string | undefined; problems: string[] }

// The pasted list at today's costs, and every reason it can't be saved.
function checkXws(text: string): Checked {
  const result = parseXwsText(text)
  if (!result.ok) return { ok: false }
  return { ok: true, pilots: atCurrentCost(result.pilots), faction: result.faction, name: result.name, problems: listProblems(result.pilots) }
}

const mutedStyle: React.CSSProperties = { fontSize: '0.8rem', color: 'var(--color-text-muted)' }
const panelStyle: React.CSSProperties = { background: 'var(--color-surface)', borderRadius: '16px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '8px' }

export default function XwingListsScreen({ onBack, onHelp, startWith }: Props) {
  const { isPortrait } = useOrientation()
  const { lists, saveList, renameList, repriceList, removeList } = useXwingLists()
  const [mode, setMode] = useState<Mode>(startWith === 'import' ? { kind: 'import' } : { kind: 'lists' })
  // The paste outlives a trip to the builder to fix it, and is dropped on the way back to the lists.
  const [importText, setImportText] = useState('')
  // A paste not yet saved lives only here, so a reload into a new version waits for it.
  useHoldsUpdate(importText !== '')
  const toLists = () => { setImportText(''); setMode({ kind: 'lists' }) }

  if (mode.kind === 'build') {
    return (
      <XwingListBuilder
        editing={mode.editing}
        start={mode.start}
        onBack={mode.start ? () => setMode({ kind: 'import' }) : toLists}
        onSaved={toLists}
        onImport={mode.editing || mode.start ? undefined : () => setMode({ kind: 'import' })}
      />
    )
  }

  if (mode.kind === 'import') {
    return (
      <ImportXws
        isPortrait={isPortrait}
        lists={lists}
        text={importText}
        onText={setImportText}
        onBack={startWith === 'import' ? onBack : toLists}
        onSave={(name, pilots, faction) => { saveList(name, pilots, faction); toLists() }}
        onFix={start => setMode({ kind: 'build', start })}
      />
    )
  }

  return (
    <AppScreenLayout>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '12px', overflowY: 'auto', color: 'var(--color-text-primary)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0, flexWrap: 'wrap' }}>
          <IconButton label="Back" onClick={onBack}><BackIcon /></IconButton>
          <h1 style={{ flex: 1, margin: 0, fontSize: '1.4rem', fontWeight: 300, letterSpacing: '0.12em', whiteSpace: 'nowrap' }}>Squad Lists</h1>
          <Button onClick={() => setMode({ kind: 'import' })}>Import XWS</Button>
          <Button variant="primary" onClick={() => setMode({ kind: 'build' })}>New list</Button>
          <IconButton label="Help" onClick={onHelp}><HelpIcon /></IconButton>
        </div>
        {lists.length === 0 && <div data-testid="xwing-lists-empty" style={mutedStyle}>No saved lists</div>}
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${isPortrait ? 1 : 2}, minmax(0, 1fr))`, gap: '12px', alignItems: 'start' }}>
          {lists.map(list => (
            <ListCard
              key={list.id}
              list={list}
              lists={lists}
              onEdit={() => setMode({ kind: 'build', editing: list })}
              onRename={name => renameList(list.id, name)}
              onReprice={() => repriceList(list.id, atCurrentCost(list.pilots))}
              onDelete={() => removeList(list.id)}
            />
          ))}
        </div>
      </div>
    </AppScreenLayout>
  )
}

function ListCard({ list, lists, onEdit, onRename, onReprice, onDelete }: {
  list: XwingList
  lists: XwingList[]
  onEdit: () => void
  onRename: (name: string) => void
  onReprice: () => void
  onDelete: () => void
}) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameError, setRenameError] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const points = pointsCheck(list.pilots)
  const t = (id: string) => `list-${id}-${list.id}`

  const saveRename = () => {
    const name = (renaming ?? '').trim()
    if (lists.some(l => l.id !== list.id && l.name === name)) {
      setRenameError(true)
      return
    }
    onRename(name)
    setRenaming(null)
  }

  return (
    <div data-testid={`list-row-${list.id}`} style={panelStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
        <span style={{ color: 'var(--color-text-body)', display: 'flex' }}><FactionIcon faction={list.faction} /></span>
        <div style={{ fontSize: '1.1rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{list.name}</div>
      </div>
      <div data-testid={t('meta')} style={mutedStyle}>{listDetail(list.pilots, list.faction)}</div>
      {points.message && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', borderRadius: '12px', padding: '6px 6px 6px 12px', minHeight: '32px', fontSize: '0.85rem', ...(points.illegal ? { background: 'rgba(var(--color-error-rgb), 0.12)', color: 'var(--color-error)' } : { background: 'rgba(var(--color-warning-rgb), 0.18)', color: 'var(--color-warning)' }) }}>
          <span data-testid={t('points')}>{points.message}</span>
          {points.changed && <Button onClick={onReprice} style={{ flexShrink: 0 }}>Update points</Button>}
        </div>
      )}
      <div style={{ fontSize: '0.8rem', lineHeight: 1.5, color: 'var(--color-text-body)' }}>{pilotSummary(list.pilots)}</div>
      {renaming !== null ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <label style={{ fontSize: '0.75rem', letterSpacing: '0.14em', color: 'var(--color-accent)' }}>
            RENAME
            <input
              data-testid={t('rename-input')}
              aria-label="New name"
              value={renaming}
              onChange={e => { setRenaming(e.target.value); setRenameError(false) }}
              style={{ ...FIELD_STYLE, width: '100%', marginTop: '6px', letterSpacing: 'normal', border: '2px solid var(--color-accent)', background: 'var(--color-bg-deep)', padding: '0 12px' }}
            />
          </label>
          {renameError && <div data-testid={t('rename-error')} style={{ ...mutedStyle, color: 'var(--color-error)' }}>Another list already has that name.</div>}
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <Button testId={t('rename-cancel')} onClick={() => setRenaming(null)}>Cancel</Button>
            <Button testId={t('rename-save')} variant="primary" disabled={renaming.trim() === ''} onClick={saveRename}>Save name</Button>
          </div>
        </div>
      ) : deleting ? (
        <div role="alertdialog" aria-label={`Delete ${list.name}?`} style={{ borderRadius: '12px', background: 'rgba(var(--color-error-rgb), 0.12)', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ fontSize: '0.95rem' }}>Delete {list.name}?</div>
          <div style={mutedStyle}>{listDetail(list.pilots, list.faction)}. This can't be undone.</div>
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <Button testId={t('delete-cancel')} onClick={() => setDeleting(false)}>Cancel</Button>
            <Button testId={t('delete-confirm')} onClick={() => { onDelete(); setDeleting(false) }} style={{ color: 'var(--color-error)' }}>Delete</Button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: '8px' }}>
          <Button testId={t('edit-btn')} onClick={onEdit}>Edit</Button>
          <Button testId={t('rename-btn')} onClick={() => { setRenaming(list.name); setRenameError(false) }}>Rename</Button>
          <Button testId={t('delete-btn')} onClick={() => setDeleting(true)}>Delete</Button>
        </div>
      )}
    </div>
  )
}

function ImportXws({ isPortrait, lists, text, onText, onBack, onSave, onFix }: {
  isPortrait: boolean
  lists: XwingList[]
  text: string
  onText: (text: string) => void
  onBack: () => void
  onSave: (name: string, pilots: XwingPilot[], faction: string | undefined) => void
  onFix: (start: BuilderStart) => void
}) {
  // Back from fixing it in the builder, the paste is checked again.
  const [checked, setChecked] = useState<Checked | null>(() => (text ? checkXws(text) : null))
  const [saving, setSaving] = useState(false)

  const canSave = checked?.ok === true && checked.problems.length === 0
  const canFix = checked?.ok === true && checked.problems.length > 0
  const fix = () => {
    if (!checked?.ok) return
    onFix({ pilots: checked.pilots.filter(p => xwaPilots[p.name]), faction: checked.faction, name: checked.name })
  }

  const result = checked === null ? (
    <div style={mutedStyle}>Paste a list and check it.</div>
  ) : !checked.ok ? (
    <div role="alert" data-testid="lists-error" style={{ fontSize: '0.9rem', color: 'var(--color-error)' }}>Couldn't read list: check you've pasted the XWS export.</div>
  ) : checked.problems.length > 0 ? (
    <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={{ fontSize: '1.05rem' }}>{checked.name ?? 'This list'} can't be saved yet</div>
      <div style={{ fontSize: '0.75rem', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--color-error)' }}>
        {checked.problems.length} {checked.problems.length === 1 ? 'problem' : 'problems'}
      </div>
      {checked.problems.map((problem, i) => (
        <div key={problem} style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
          <span style={{ flexShrink: 0, width: '22px', height: '22px', borderRadius: '11px', background: 'rgba(var(--color-error-rgb), 0.2)', color: 'var(--color-error)', fontSize: '0.8rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
          <span style={{ fontSize: '0.9rem', lineHeight: 1.4 }}>{problem}</span>
        </div>
      ))}
    </div>
  ) : (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <span style={{ color: 'var(--color-text-body)', display: 'flex' }}><FactionIcon faction={checked.faction} /></span>
        <div style={{ fontSize: '1.05rem' }}>{checked.name ?? 'Unnamed list'}</div>
      </div>
      <div data-testid="lists-new-meta" style={mutedStyle}>{listDetail(checked.pilots, checked.faction)}</div>
      <div data-testid="lists-preview" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {displayPilots(checked.pilots).map((p, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '0.85rem', color: 'var(--color-text-body)' }}>
            <span>{p.displayName} · {p.ship}</span>
            <span>{p.points}</span>
          </div>
        ))}
      </div>
    </>
  )

  return (
    <AppScreenLayout>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '12px', overflowY: isPortrait ? 'auto' : undefined, color: 'var(--color-text-primary)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
          <IconButton label="Back" onClick={onBack}><BackIcon /></IconButton>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 300, letterSpacing: '0.08em' }}>Import XWS</h1>
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>Export your list as XWS from any squad builder, copy, paste here</div>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: isPortrait ? 'column' : 'row', gap: '12px' }}>
          <div style={{ flex: 1, minWidth: 0, minHeight: isPortrait ? '30vh' : 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <textarea
              data-testid="lists-textarea"
              aria-label="XWS text"
              placeholder="Paste XWS JSON"
              value={text}
              onChange={e => onText(e.target.value)}
              style={{
                ...FIELD_STYLE, flex: 1, height: 'auto', minHeight: isPortrait ? '30vh' : 0, resize: 'none', border: '2px solid var(--color-surface-raised)',
                background: 'var(--color-bg-deep)', color: 'var(--color-text-body)', fontFamily: "Consolas, 'Courier New', monospace", padding: '10px 12px', wordBreak: 'break-all',
              }}
            />
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button onClick={() => { onText(''); setChecked(null) }} style={{ flex: 1 }}>Clear</Button>
              <Button onClick={() => setChecked(checkXws(text))} style={{ flex: 1 }}>Check</Button>
            </div>
          </div>
          <div style={{ width: isPortrait ? undefined : '340px', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '8px', minHeight: 0 }}>
            <div style={{ ...panelStyle, flex: isPortrait ? undefined : 1, overflowY: 'auto', minHeight: 0 }}>{result}</div>
            <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
              {canFix && <Button onClick={fix} style={{ flex: 1, minHeight: '52px' }}>Fix in builder</Button>}
              <Button variant="primary" disabled={!canSave} onClick={() => setSaving(true)} style={{ flex: 1, minHeight: '52px' }}>Save list</Button>
            </div>
          </div>
        </div>
      </div>
      {checked?.ok && (
        <XwingSaveListSheet
          open={saving}
          pilots={checked.pilots}
          faction={checked.faction}
          lists={lists}
          initialName={checked.name ?? ''}
          onClose={() => setSaving(false)}
          onSave={name => { setSaving(false); onSave(name, checked.pilots, checked.faction) }}
        />
      )}
    </AppScreenLayout>
  )
}
