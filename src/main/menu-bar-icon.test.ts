import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import type { MenuBar } from '../core/core'
import { menuTemplate } from './menu-bar-icon'

const actions: MenuBar['actions'] = [
  { action: 'newSession', label: 'New Session' },
  { action: 'openSettingsJson', label: 'Open Settings (JSON)' },
  { action: 'openKeyboardShortcutsJson', label: 'Open Keyboard Shortcuts (JSON)' },
  { action: 'quit', label: 'Quit Blind' },
  { action: 'quitAndEndShells', label: 'Quit and End Shells' },
]

// Each item as what the menu shows: its label, a separator as `---`, a disabled item marked and never opened, a
// submenu nested.
function shown (items: MenuItemConstructorOptions[]): unknown[] {
  return items.map((item) => {
    if (item.type === 'separator') return '---'
    if (item.enabled === false) return `${item.label} (disabled)`
    if (item.submenu) return { [item.label!]: shown(item.submenu as MenuItemConstructorOptions[]) }
    return item.label
  })
}

// The menu for these Sessions and every action, with each Session and action chosen from it noted in `chosen`.
function template (menuBar: Omit<MenuBar, 'actions'>) {
  const chosen: string[] = []
  const items = menuTemplate(
    { ...menuBar, actions },
    {
      menuBarSessionChosen: (sessionId) => chosen.push(`session ${sessionId}`),
      menuBarActionChosen: (action) => chosen.push(`action ${action}`),
    }
  )
  return { items, chosen }
}

// The item labelled `label`, in the menu or a submenu.
function find (items: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions | undefined {
  for (const item of items) {
    if (item.label === label) return item
    const inSubmenu = item.submenu && find(item.submenu as MenuItemConstructorOptions[], label)
    if (inSubmenu) return inSubmenu
  }
}

// Clicks the item, as choosing it from the menu does.
function choose (item: MenuItemConstructorOptions) {
  (item.click as () => void)()
}

describe("the menu bar icon's menu", () => {
  it('lists the Open Sessions, then the actions with the Closed Sessions in a submenu after New Session', () => {
    const { items } = template({
      open: [{ sessionId: 'a', label: 'blind' }, { sessionId: 'b', label: 'api' }],
      closed: [{ sessionId: 'c', label: 'zed' }, { sessionId: 'd', label: 'Session 1 (~/code/api)' }],
    })

    expect(shown(items)).toEqual([
      'blind',
      'api',
      '---',
      'New Session',
      { 'Closed Sessions': ['zed', 'Session 1 (~/code/api)'] },
      'Open Settings (JSON)',
      'Open Keyboard Shortcuts (JSON)',
      'Quit Blind',
      'Quit and End Shells',
    ])
  })

  it('keeps the Closed Sessions submenu, disabled, when there are none', () => {
    const { items } = template({ open: [{ sessionId: 'a', label: 'blind' }], closed: [] })

    expect(shown(items).slice(0, 5)).toEqual([
      'blind',
      '---',
      'New Session',
      'Closed Sessions (disabled)',
      'Open Settings (JSON)',
    ])
  })

  it('starts with the actions, no separator above them, when there are no Open Sessions', () => {
    const { items } = template({ open: [], closed: [{ sessionId: 'c', label: 'zed' }] })

    expect(shown(items).slice(0, 2)).toEqual(['New Session', { 'Closed Sessions': ['zed'] }])
  })

  it('chooses the Session or action an item names', () => {
    const { items, chosen } = template({
      open: [{ sessionId: 'a', label: 'blind' }],
      closed: [{ sessionId: 'c', label: 'zed' }],
    })

    choose(find(items, 'blind')!)
    choose(find(items, 'zed')!)
    choose(find(items, 'Quit Blind')!)

    expect(chosen).toEqual(['session a', 'session c', 'action quit'])
  })
})
