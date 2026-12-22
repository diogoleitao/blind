import { describe, expect, it } from 'vitest'
import type { ActivitySound } from './config'
import { invalidMark } from './editable-settings'
import {
  type CommandPalette,
  type PaletteInput,
  type PaletteResult,
  type PaletteRow,
  type PaletteSearch,
  type PaletteSource,
  paletteAfter,
  paletteShown,
  type PaletteView,
  previewedMenuBarIcon,
  previewedTheme,
} from './command-palette'
import { defaultTheme } from './themes'

const session = (sessionId: string, label: string, current = false): Extract<PaletteResult, { type: 'session' }> => ({
  type: 'session',
  sessionId,
  label,
  closed: false,
  current,
  activity: false,
})

// What the fake source lists for each search, before it narrows them to the rows whose label holds what was typed.
type Listed = { [Type in PaletteSearch['type']]?: PaletteResult[] }

const everything: PaletteResult[] = [
  session('session-1', 'web', true),
  session('session-2', 'api'),
  { type: 'action', action: 'newTab', label: 'New Tab' },
]

// A source that lists, for each search, what `listed` gives it, narrowed to the labels that hold the text typed; a
// setting's values are listed under `settingValues`, whatever the setting.
function sourceOf (listed: Listed): PaletteSource & { searched: [PaletteSearch, string][] } {
  const searched: [PaletteSearch, string][] = []
  return {
    searched,
    search (search, text) {
      searched.push([search, text])
      return (listed[search.type] ?? []).filter((result) => result.label.includes(text))
    },
  }
}

// The palette after each input in turn, each followed by building its view from the source as core does, with every
// action returned along the way and the last view.
function after (inputs: PaletteInput[], { palette = closed, source = sourceOf({ everything }) } = {}) {
  let actions: unknown[] = []
  let view: PaletteView | undefined
  for (const input of inputs) {
    const changed = paletteAfter(palette, input)
    const shown = paletteShown(changed.palette, source)
    palette = shown.palette
    view = shown.view
    actions = [...actions, ...changed.actions, ...shown.actions]
  }
  return { palette, actions, view: view! }
}

const closed: CommandPalette = { entry: 0 }

const toggle: PaletteInput = { type: 'toggle', sessionId: 'session-1' }

// The labels of the rows the view lists, the selected one marked with `>`.
function labels (view: PaletteView) {
  return view.rows.map((row, index) => `${index === view.selected ? '>' : ' '}${row.label}`)
}

describe('the Command Palette', () => {
  it('opens on the toggle in the Session window, listing everything with the first row selected', () => {
    const { view, palette } = after([toggle])

    expect(view.shown).toBe(true)
    expect(labels(view)).toEqual(['>web', ' api', ' New Tab'])
    expect(palette.sessionId).toBe('session-1')
  })

  it('closes on the toggle in the window showing it', () => {
    const { view, palette } = after([toggle, toggle])

    expect(view.shown).toBe(false)
    expect(palette.sessionId).toBe('session-1')
  })

  it("opens on the toggle in another Session's window there instead, closing it in the first", () => {
    const { view, palette } = after([toggle, { type: 'toggle', sessionId: 'session-2' }])

    expect(view.shown).toBe(true)
    expect(palette.sessionId).toBe('session-2')
  })

  it('lists the rows for the newest text typed, the first selected, in the same entry', () => {
    const opened = after([toggle]).view

    const { view } = after([toggle, typed('a'), moved(1), typed('ap')])

    expect(labels(view)).toEqual(['>api'])
    expect(view.entry).toBe(opened.entry)
  })

  it('moves the selection by the step, wrapping around, in the same entry', () => {
    const opened = after([toggle]).view

    expect(labels(after([toggle, moved(1)]).view)).toEqual([' web', '>api', ' New Tab'])
    expect(labels(after([toggle, moved(-1)]).view)).toEqual([' web', ' api', '>New Tab'])
    expect(after([toggle, moved(1)]).view.entry).toBe(opened.entry)
  })

  it('ignores what another Session window sends', () => {
    const { view } = after([toggle, { type: 'paletteTyped', sessionId: 'session-2', text: 'ap' }])

    expect(labels(view)).toEqual(['>web', ' api', ' New Tab'])
  })

  describe('choosing', () => {
    it('closes on a Session, a Tab or a Pane, jumping to it', () => {
      const listed: Listed = {
        everything: [
          session('session-2', 'api'),
          { type: 'tab', tabId: 'tab-1', label: 'vim', sessionLabel: 'web', current: false, activity: false },
          {
            type: 'pane',
            paneId: 'pane-1',
            label: 'src',
            workingDirectory: '~/src',
            sessionLabel: 'web',
            current: false,
            activity: false,
          },
        ],
      }
      const choosing = (row: number) => after([toggle, clicked(row)], { source: sourceOf(listed) })

      expect(choosing(0).actions).toEqual([{ type: 'jumpToSession', sessionId: 'session-2' }])
      expect(choosing(1).actions).toEqual([{ type: 'jumpToTab', tabId: 'tab-1' }])
      expect(choosing(2).actions).toEqual([{ type: 'jumpToPane', paneId: 'pane-1' }])
      expect(choosing(0).view.shown).toBe(false)
    })

    it('chooses the selected row on Enter', () => {
      const { actions, view } = after([toggle, moved(2), entered])

      expect(actions).toEqual([{ type: 'runAppAction', action: 'newTab' }])
      expect(view.shown).toBe(false)
    })

    it('does nothing on the Current Session, Tab or Pane, leaving the palette open', () => {
      const { actions, view } = after([toggle, entered])

      expect(actions).toEqual([])
      expect(view.shown).toBe(true)
    })

    it('does nothing on a notice, leaving the palette open', () => {
      const source = sourceOf({ settings: [{ type: 'settingNotice', label: 'The settings file is unreadable' }] })

      const { actions, view } = after([pick({ type: 'settings' }), entered], { source })

      expect(actions).toEqual([])
      expect(view.shown).toBe(true)
    })

    it('copies a part of the Build, leaving the palette open', () => {
      const source = sourceOf({ build: [{ type: 'build', label: 'Commit: 45e9d74', copies: '45e9d74b1c' }] })

      const { actions, view } = after([pick({ type: 'build' }), entered], { source })

      expect(actions).toEqual([{ type: 'copy', text: '45e9d74b1c' }])
      expect(view.shown).toBe(true)
    })

    it('starts a Workflow, or opens one to edit', () => {
      const workflows = (edit?: true): Listed => ({ workflows: [{ type: 'workflow', name: 'PR', label: 'PR', edit }] })

      const started = after([pick({ type: 'workflows' }), entered], { source: sourceOf(workflows()) })
      const edited = after([pick({ type: 'workflows', edit: true }), entered], { source: sourceOf(workflows(true)) })

      expect(started.actions).toEqual([{ type: 'startWorkflow', name: 'PR' }])
      expect(edited.actions).toEqual([{ type: 'editWorkflow', name: 'PR' }])
    })

    it('does nothing past the last row', () => {
      const { actions, view } = after([toggle, clicked(3)])

      expect(actions).toEqual([])
      expect(view.shown).toBe(true)
    })
  })

  describe('a picker', () => {
    const theme = (name: string, inEffect = false): PaletteResult => ({ type: 'theme', name, label: name, inEffect })
    const sound = (name: ActivitySound, inEffect = false): PaletteResult => ({
      type: 'activitySound',
      sound: name,
      label: name,
      inEffect,
    })
    const themes = sourceOf({
      themes: [theme('Default'), theme('Dracula', true), theme('Nord')],
      menuBarIcons: [
        { type: 'menuBarIcon', icon: 'monochrome', label: 'Monochrome', inEffect: true },
        { type: 'menuBarIcon', icon: 'colour', label: 'Colour', inEffect: false },
      ],
      activitySounds: [sound('Basso'), sound('Glass', true), sound('Ping')],
    })
    const pickThemes = pick({ type: 'themes' })
    const pickSounds = pick({ type: 'activitySounds' })

    it('opens with the choice in effect selected, previewing nothing', () => {
      const { view, palette, actions } = after([pickThemes], { source: themes })

      expect(labels(view)).toEqual([' Default', '>Dracula', ' Nord'])
      expect(previewedTheme(palette)).toBeUndefined()
      expect(after([pickSounds], { source: themes }).actions).toEqual([])
      expect(actions).toEqual([])
    })

    it('previews the Theme or menu bar icon the selection moves to, until the palette closes', () => {
      const moved1 = after([pickThemes, moved(1)], { source: themes })
      const icon = after([pick({ type: 'menuBarIcons' }), moved(1)], { source: themes })

      expect(previewedTheme(moved1.palette)).toBe('Nord')
      expect(previewedMenuBarIcon(icon.palette)).toBe('colour')
      expect(previewedTheme(after([pickThemes, moved(1), escaped], { source: themes }).palette)).toBeUndefined()
      expect(previewedMenuBarIcon(after([pick({ type: 'menuBarIcons' }), moved(1), escaped], { source: themes }).palette))
        .toBeUndefined()
    })

    it('plays the Activity sound the selection moves to', () => {
      const { actions } = after([pickSounds, moved(1), moved(-1)], { source: themes })

      expect(actions).toEqual([
        { type: 'playActivitySound', sound: 'Ping' },
        { type: 'playActivitySound', sound: 'Glass' },
      ])
    })

    it('selects the first row on typing, previewing it only when it is another choice', () => {
      expect(after([pickSounds, typed('i')], { source: themes }).actions).toEqual([
        { type: 'playActivitySound', sound: 'Ping' },
      ])
      expect(after([pickSounds, typed('Gl')], { source: themes }).actions).toEqual([])
      expect(previewedTheme(after([pickThemes, typed('N')], { source: themes }).palette)).toBe('Nord')
    })

    it('closes on choosing, ending the preview and choosing it', () => {
      const theme = after([pickThemes, moved(1), entered], { source: themes })
      const icon = after([pick({ type: 'menuBarIcons' }), moved(1), entered], { source: themes })
      const played = after([pickSounds, entered], { source: themes })

      expect(theme.actions).toEqual([{ type: 'chooseTheme', name: 'Nord' }])
      expect(previewedTheme(theme.palette)).toBeUndefined()
      expect(theme.view.shown).toBe(false)
      expect(icon.actions).toEqual([{ type: 'chooseMenuBarIcon', icon: 'colour' }])
      expect(played.actions).toEqual([{ type: 'chooseActivitySound', sound: 'Glass' }])
    })

    it('ends its preview as the palette opens in another mode or window', () => {
      const previewing = after([pickThemes, moved(1)], { source: themes }).palette

      expect(previewedTheme(after([toggle], { palette: previewing, source: themes }).palette)).toBeUndefined()
      expect(previewedTheme(after([{ type: 'toggle', sessionId: 'session-2' }], { palette: previewing, source: themes }).palette))
        .toBeUndefined()
    })
  })

  describe('the settings list', () => {
    const setting = (name: string, value: string): PaletteResult => ({
      type: 'setting',
      name,
      label: name,
      value,
      description: `What ${name} does`,
      invalid: false,
    })
    const value = (name: string, inEffect = false): PaletteResult => ({
      type: 'settingValue',
      setting: 'pane.scrollBar',
      value: name === 'true',
      label: name,
      inEffect,
    })
    const source = sourceOf({
      settings: [setting('pane.padding', '4'), setting('pane.scrollBar', 'false'), setting('theme', 'Nord')],
      settingValues: [value('true'), value('false', true)],
      themes: [
        { type: 'theme', name: 'Default', label: 'Default', inEffect: false },
        { type: 'theme', name: 'Nord', label: 'Nord', inEffect: true },
      ],
    })
    const settingsList = pick({ type: 'settings' })

    it('lists the values of the setting chosen, the value in effect selected, in a new entry', () => {
      const listed = after([settingsList], { source })

      const { view } = after([settingsList, moved(1), entered], { source })

      expect(labels(view)).toEqual([' true', '>false'])
      expect(view.entry).toBeGreaterThan(listed.view.entry)
      expect(source.searched.at(-1)).toEqual([{ type: 'settingValues', setting: 'pane.scrollBar' }, ''])
    })

    it('lists the Themes for the theme setting, previewing them as Change Theme does', () => {
      const { view, palette, actions } = after([settingsList, moved(-1), entered, moved(1)], { source })

      expect(labels(view)).toEqual(['>Default', ' Nord'])
      expect(previewedTheme(palette)).toBe('Default')
      expect(actions).toEqual([])
    })

    it("sets a setting's value chosen, going back to the settings list with the setting selected", () => {
      const before = after([settingsList, moved(1), entered], { source })

      const { view, actions } = after([settingsList, moved(1), entered, moved(1), entered], { source })

      expect(actions).toEqual([{ type: 'setSetting', setting: 'pane.scrollBar', value: true }])
      expect(labels(view)).toEqual([' pane.padding', '>pane.scrollBar', ' theme'])
      expect(view.entry).toBeGreaterThan(before.view.entry)
    })

    it("chooses a Theme from the theme setting's values, ending the preview and going back to the settings list", () => {
      const { view, palette, actions } = after([settingsList, moved(-1), entered, moved(1), entered], { source })

      expect(actions).toEqual([{ type: 'chooseTheme', name: 'Default' }])
      expect(previewedTheme(palette)).toBeUndefined()
      expect(labels(view)).toEqual([' pane.padding', ' pane.scrollBar', '>theme'])
    })

    it("goes back on Escape from a setting's values to the settings list, the setting selected, ending any preview", () => {
      const { view, palette } = after([settingsList, moved(-1), entered, moved(1), escaped], { source })

      expect(view.shown).toBe(true)
      expect(labels(view)).toEqual([' pane.padding', ' pane.scrollBar', '>theme'])
      expect(previewedTheme(palette)).toBeUndefined()
    })

    it('closes on Escape from the settings list', () => {
      expect(after([settingsList, moved(1), entered, escaped, escaped], { source }).view.shown).toBe(false)
    })
  })

  describe('the view', () => {
    it("starts each entry's input empty and writable, with a placeholder naming what's listed", () => {
      const placeholder = (search: PaletteSearch) => after([pick(search)]).view.input

      expect(after([toggle]).view.input).toEqual({ text: '', placeholder: '', readOnly: false })
      expect(placeholder({ type: 'themes' })?.placeholder).toBe('Theme')
      expect(placeholder({ type: 'menuBarIcons' })?.placeholder).toBe('Menu bar icon')
      expect(placeholder({ type: 'activitySounds' })?.placeholder).toBe('Activity sound')
      expect(placeholder({ type: 'build' })?.placeholder).toBe('Build')
      expect(placeholder({ type: 'workflows' })?.placeholder).toBe('Workflow')
      expect(placeholder({ type: 'workflows', edit: true })?.placeholder).toBe('Workflow')
      expect(placeholder({ type: 'settings' })?.placeholder).toBe('Setting')
    })

    it("names the setting whose values are listed in the input's placeholder", () => {
      const source = sourceOf({
        settings: [
          { type: 'setting', name: 'pane.scrollBar', label: 'pane.scrollBar', value: 'false', description: '', invalid: false },
          { type: 'setting', name: 'theme', label: 'theme', value: 'Nord', description: '', invalid: false },
        ],
      })

      expect(after([pick({ type: 'settings' }), entered], { source }).view.input?.placeholder).toBe('pane.scrollBar')
      expect(after([pick({ type: 'settings' }), moved(1), entered], { source }).view.input?.placeholder).toBe('theme')
    })

    it('keeps the text typed', () => {
      expect(after([toggle, typed('ap')]).view.input?.text).toBe('ap')
    })

    it('draws a Session, a Tab and a Pane with what places them and their kind, marked as the results are', () => {
      const listed: Listed = {
        everything: [
          { ...session('session-2', 'old', false), closed: true, activity: true, marker: 'Ⓢ' },
          {
            type: 'tab',
            tabId: 'tab-1',
            label: 'vim',
            sessionLabel: 'web',
            current: true,
            activity: false,
            hiddenTab: true,
          },
          {
            type: 'pane',
            paneId: 'pane-1',
            label: 'src',
            workingDirectory: '~/src',
            sessionLabel: 'web',
            current: false,
            activity: false,
          },
        ],
      }

      const { view } = after([toggle], { source: sourceOf(listed) })

      expect(view.rows).toEqual([
        { ...plainRow, label: 'old', detail: 'Closed', kind: 'Session', marker: 'Ⓢ', activity: true },
        { ...plainRow, label: 'vim', detail: 'web', kind: 'Current Tab', current: true, hiddenTab: true },
        { ...plainRow, label: 'src', detail: '~/src · web', kind: 'Pane' },
      ])
    })

    it('draws the nested view by level, a level-0 row followed by deeper ones as a parent, without details', () => {
      const listed: Listed = {
        everything: [
          { ...session('session-1', 'web'), level: 0 },
          { type: 'tab', tabId: 'tab-1', label: 'vim', sessionLabel: 'web', current: false, activity: false, level: 1 },
          { ...session('session-2', 'api'), level: 0 },
          { type: 'action', action: 'newTab', label: 'New Tab', level: 0 },
        ],
      }

      const { view } = after([toggle], { source: sourceOf(listed) })

      expect(view.rows.map(({ level, parent, detail }) => ({ level, parent, detail }))).toEqual([
        { level: 0, parent: true, detail: '' },
        { level: 1, parent: false, detail: '' },
        { level: 0, parent: false, detail: '' },
        { level: 0, parent: false, detail: '' },
      ])
    })

    it("draws the choice in effect, a notice, and the selected setting's description alone", () => {
      const listed: Listed = {
        settings: [
          { type: 'setting', name: 'pane.padding', label: 'pane.padding', value: '4', description: 'Space', invalid: true },
          { type: 'setting', name: 'theme', label: 'theme', value: 'Nord', description: 'Colours', invalid: false },
        ],
        themes: [{ type: 'theme', name: 'Nord', label: 'Nord', inEffect: true }],
        build: [{ type: 'settingNotice', label: 'Unreadable' }],
      }
      const source = sourceOf(listed)

      expect(after([pick({ type: 'settings' })], { source }).view.rows).toEqual([
        { ...plainRow, label: 'pane.padding', detail: `4${invalidMark}`, kind: 'Setting', description: 'Space' },
        { ...plainRow, label: 'theme', detail: 'Nord', kind: 'Setting' },
      ])
      expect(after([pick({ type: 'themes' })], { source }).view.rows).toEqual([
        { ...plainRow, label: 'Nord', kind: 'Theme', inEffect: true },
      ])
      expect(after([pick({ type: 'build' })], { source }).view.rows).toEqual([
        { ...plainRow, label: 'Unreadable', kind: '', notice: true },
      ])
    })
  })

  describe('closed by core', () => {
    it('closes from any mode, ending any preview', () => {
      const source = sourceOf({ themes: [{ type: 'theme', name: 'Nord', label: 'Nord', inEffect: false }] })

      const { view, palette, actions } = after([pick({ type: 'themes' }), close], { source })

      expect(view.shown).toBe(false)
      expect(previewedTheme(palette)).toBeUndefined()
      expect(actions).toEqual([])
    })

    it('leaves a closed palette closed', () => {
      expect(after([close]).view.shown).toBe(false)
    })
  })

  describe("asking for a Session's name", () => {
    const asking: PaletteInput = { type: 'askSessionName', sessionId: 'session-1', suggestion: 'web' }

    it('offers the suggestion in a new entry, with no rows', () => {
      const opened = after([toggle]).view

      const { view } = after([toggle, asking])

      expect(view).toEqual({
        shown: true,
        entry: opened.entry + 1,
        input: { text: 'web', placeholder: 'Session name', readOnly: false },
        rows: [],
        selected: 0,
      })
    })

    it("closes on Enter, renaming the palette's Session to the text typed", () => {
      const { view, actions } = after([asking, typed('api'), entered])

      expect(view.shown).toBe(false)
      expect(actions).toEqual([{ type: 'renameSession', sessionId: 'session-1', name: 'api' }])
    })
  })

  describe("asking for a Tab's title", () => {
    const asking: PaletteInput = { type: 'askTabTitle', sessionId: 'session-1', tabId: 'tab-1', suggestion: 'vim' }

    it('offers the suggestion, with no rows', () => {
      const { view } = after([asking])

      expect(view.input).toEqual({
        text: 'vim',
        placeholder: 'Tab title, or empty to follow the running program',
        readOnly: false,
      })
      expect(view.rows).toEqual([])
    })

    it('closes on Enter, renaming the Tab to the text typed, even an empty one', () => {
      expect(after([asking, typed('logs'), entered]).actions).toEqual([{ type: 'renameTab', tabId: 'tab-1', title: 'logs' }])

      const { view, actions } = after([asking, typed(''), entered])

      expect(view.shown).toBe(false)
      expect(actions).toEqual([{ type: 'renameTab', tabId: 'tab-1', title: '' }])
    })
  })

  describe("asking for a new Workflow's name", () => {
    const asking: PaletteInput = { type: 'askWorkflowName', sessionId: 'session-1' }

    it('starts empty, with no rows', () => {
      const { view } = after([asking])

      expect(view.input).toEqual({ text: '', placeholder: 'New Workflow name', readOnly: false })
      expect(view.rows).toEqual([])
    })

    it("closes on Enter, making a Workflow of the name typed in the palette's Session", () => {
      const { view, actions } = after([asking, typed('PR review'), entered])

      expect(view.shown).toBe(false)
      expect(actions).toEqual([{ type: 'newWorkflow', sessionId: 'session-1', name: 'PR review' }])
    })

    it('stays open in the same entry on Enter with an empty or blank name', () => {
      const opened = after([asking]).view

      for (const name of ['', '   ']) {
        const { view, actions } = after([asking, typed(name), entered])
        expect(view.shown).toBe(true)
        expect(view.entry).toBe(opened.entry)
        expect(actions).toEqual([])
      }
    })
  })

  describe("asking for a Workflow's values", () => {
    const asking: PaletteInput = {
      type: 'askWorkflowValues',
      sessionId: 'session-1',
      workflow: 'PR review',
      placeholders: [
        { name: 'pr', optional: false },
        { name: 'extra', optional: true },
      ],
    }

    it('asks for each placeholder in order, each in a new entry starting empty, with no rows', () => {
      const first = after([asking]).view
      const second = after([asking, typed('42'), entered]).view

      expect(first.input).toEqual({ text: '', placeholder: 'PR review › pr', readOnly: false })
      expect(first.rows).toEqual([])
      expect(second.input).toEqual({ text: '', placeholder: 'PR review › extra (optional)', readOnly: false })
      expect(second.entry).toBe(first.entry + 1)
    })

    it('closes after the last value, running the Workflow with every value given', () => {
      const { view, actions } = after([asking, typed('42'), entered, typed('--draft'), entered])

      expect(view.shown).toBe(false)
      expect(actions).toEqual([{ type: 'runWorkflow', name: 'PR review', values: { pr: '42', extra: '--draft' } }])
    })

    it('takes an empty value for an optional placeholder', () => {
      const { actions } = after([asking, typed('42'), entered, entered])

      expect(actions).toEqual([{ type: 'runWorkflow', name: 'PR review', values: { pr: '42', extra: '' } }])
    })

    it('keeps asking for a required placeholder in the same entry on Enter with an empty value', () => {
      const first = after([asking]).view

      const { view, actions } = after([asking, entered])

      expect(view.entry).toBe(first.entry)
      expect(view.input?.placeholder).toBe('PR review › pr')
      expect(actions).toEqual([])
    })

    it('runs a Workflow without placeholders at once, asking nothing', () => {
      const { view, actions } = after([{ ...asking, placeholders: [] }])

      expect(view.shown).toBe(false)
      expect(actions).toEqual([{ type: 'runWorkflow', name: 'PR review', values: {} }])
    })

    it('closes on Escape, or as its window closes it, dropping the values given', () => {
      for (const closing of [escaped, { type: 'paletteClosed', sessionId: 'session-1' }] as PaletteInput[]) {
        const { view, actions, palette } = after([asking, typed('42'), entered, closing])
        expect(view.shown).toBe(false)
        expect(actions).toEqual([])
        expect(after([typed('x'), entered], { palette }).actions).toEqual([])
      }
    })
  })

  describe('an Import', () => {
    const readyTheme: PaletteInput = {
      type: 'showImport',
      sessionId: 'session-1',
      of: 'theme',
      shown: { type: 'ready', name: 'dracula', fileName: 'dracula.jsonc', text: '{ "name": "dracula" }', theme: defaultTheme },
    }
    const steps = [
      { number: 1, kind: 'Type', text: 'claude' },
      { number: 2, kind: 'Action', text: 'Rename Tab' },
    ] as const
    const readyWorkflow: PaletteInput = {
      type: 'showImport',
      sessionId: 'session-1',
      of: 'workflow',
      shown: {
        type: 'ready',
        workflow: { name: 'PR review', steps: [{ type: 'claude' }, { action: 'renameTab' }] },
        fileName: 'pr_review.jsonc',
        text: '{ "name": "PR review" }',
      },
    }
    const refusedTheme: PaletteInput = {
      type: 'showImport',
      sessionId: 'session-1',
      of: 'theme',
      shown: { type: 'refused', sourceFileName: 'nord.conf', name: 'Nord', reason: 'nameTaken', takenBy: 'Nord' },
    }
    const refusedWorkflow: PaletteInput = {
      type: 'showImport',
      sessionId: 'session-1',
      of: 'workflow',
      shown: { type: 'refused', sourceFileName: 'notes.txt', reason: 'unreadable' },
    }

    it("shows a ready Theme in a new entry under its name, read-only, with no rows, its colours and file's name in the panel", () => {
      const opened = after([toggle]).view

      const { view } = after([toggle, readyTheme])

      expect(view).toEqual({
        shown: true,
        entry: opened.entry + 1,
        input: { text: 'Import Theme › dracula', placeholder: '', readOnly: true },
        rows: [],
        selected: 0,
        panel: { type: 'theme', theme: defaultTheme, fileName: 'dracula.jsonc' },
      })
    })

    it("shows a ready Workflow under its name, its numbered Steps and file's name in the panel", () => {
      const { view } = after([readyWorkflow])

      expect(view.input).toEqual({ text: 'Import Workflow › PR review', placeholder: '', readOnly: true })
      expect(view.rows).toEqual([])
      expect(view.panel).toEqual({ type: 'workflow', steps, fileName: 'pr_review.jsonc' })
    })

    it("shows a refused Theme or Workflow under the picked file's name, saying why in the panel", () => {
      const theme = after([refusedTheme]).view
      const workflow = after([refusedWorkflow]).view

      expect(theme.input?.text).toBe('Import Theme › nord.conf')
      expect(theme.panel).toEqual({
        type: 'refused',
        title: "Couldn't import nord.conf",
        detail: 'Nord is a built-in Theme. Rename nord.conf and import it again.',
      })
      expect(workflow.input?.text).toBe('Import Workflow › notes.txt')
      expect(workflow.panel).toEqual({
        type: 'refused',
        title: "Couldn't import notes.txt",
        detail: "It couldn't be read, or is larger than 1 MB.",
      })
    })

    it('closes on Enter on a ready Import, saving its file', () => {
      const theme = after([readyTheme, entered])
      const workflow = after([readyWorkflow, entered])

      expect(theme.view.shown).toBe(false)
      expect(theme.actions).toEqual([
        { type: 'saveFile', of: 'theme', fileName: 'dracula.jsonc', text: '{ "name": "dracula" }' },
      ])
      expect(workflow.view.shown).toBe(false)
      expect(workflow.actions).toEqual([
        { type: 'saveFile', of: 'workflow', fileName: 'pr_review.jsonc', text: '{ "name": "PR review" }' },
      ])
    })

    it('closes on Enter on a refused Import, running its Import App Action to pick another file', () => {
      const theme = after([refusedTheme, entered])
      const workflow = after([refusedWorkflow, entered])

      expect(theme.view.shown).toBe(false)
      expect(theme.actions).toEqual([{ type: 'runAppAction', action: 'importTheme' }])
      expect(workflow.view.shown).toBe(false)
      expect(workflow.actions).toEqual([{ type: 'runAppAction', action: 'importWorkflow' }])
    })

    it('closes on Escape, or as its window closes it, dropping a ready or refused Import', () => {
      const closing = [escaped, { type: 'paletteClosed', sessionId: 'session-1' }] as PaletteInput[]

      for (const importing of [readyTheme, readyWorkflow, refusedTheme, refusedWorkflow]) {
        for (const input of closing) {
          const { view, actions, palette } = after([importing, input])
          expect(view.shown).toBe(false)
          expect(actions).toEqual([])
          expect(after([entered], { palette }).actions).toEqual([])
        }
      }
    })

    it("closes by core, by the toggle, or as the palette opens in another Session's window, saving nothing", () => {
      const closing = [close, toggle, { type: 'toggle', sessionId: 'session-2' }] as PaletteInput[]

      for (const input of closing) {
        const { actions, palette } = after([readyTheme, input])
        expect(actions).toEqual([])
        const enteredThere: PaletteInput = { type: 'paletteEntered', sessionId: palette.sessionId! }
        expect(after([enteredThere], { palette }).actions).not.toContainEqual(
          expect.objectContaining({ type: 'saveFile' })
        )
      }
    })

    it('ignores typing, moving and clicks', () => {
      const shown = after([readyTheme]).view

      const { view, actions } = after([readyTheme, typed('x'), moved(1), clicked(0)])

      expect(view).toEqual(shown)
      expect(actions).toEqual([])
    })
  })

  it('closes on Escape, or as its window closes it', () => {
    expect(after([toggle, escaped]).view.shown).toBe(false)
    expect(after([toggle, { type: 'paletteClosed', sessionId: 'session-1' }]).view.shown).toBe(false)
  })
})

// A row with nothing marked, its label, detail and kind to fill in.
const plainRow: PaletteRow = {
  label: '',
  detail: '',
  kind: '',
  activity: false,
  inEffect: false,
  current: false,
  notice: false,
  hiddenTab: false,
  parent: false,
}

const entered: PaletteInput = { type: 'paletteEntered', sessionId: 'session-1' }

const close: PaletteInput = { type: 'close' }

const escaped: PaletteInput = { type: 'paletteEscaped', sessionId: 'session-1' }

function clicked (row: number): PaletteInput {
  return { type: 'paletteRowClicked', sessionId: 'session-1', row }
}

function pick (search: PaletteSearch): PaletteInput {
  return { type: 'pick', sessionId: 'session-1', search }
}

function typed (text: string): PaletteInput {
  return { type: 'paletteTyped', sessionId: 'session-1', text }
}

function moved (step: number): PaletteInput {
  return { type: 'paletteMoved', sessionId: 'session-1', step }
}
