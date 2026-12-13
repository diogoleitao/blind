import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { applicationMenuTemplate } from './application-menu'

// Each menu by its label, with the roles of its items in order, a separator as `---`.
function shown (items: MenuItemConstructorOptions[]) {
  return items.map((menu) => ({
    [menu.label!]: (menu.submenu as MenuItemConstructorOptions[]).map((item) =>
      item.type === 'separator' ? '---' : item.role
    ),
  }))
}

const quitAndEdit = [
  { Blind: ['quit'] },
  { Edit: ['undo', 'redo', '---', 'cut', 'copy', 'paste', 'selectAll'] },
]

describe('the application menu', () => {
  it('holds only Quit and the Edit items in the installed app', () => {
    expect(shown(applicationMenuTemplate({ developerTools: false }))).toEqual(quitAndEdit)
  })

  it('adds Toggle Developer Tools when running from the repo', () => {
    expect(shown(applicationMenuTemplate({ developerTools: true }))).toEqual([
      ...quitAndEdit,
      { Developer: ['toggleDevTools'] },
    ])
  })
})
