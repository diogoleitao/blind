import { join } from 'node:path'
import { Menu, type MenuItemConstructorOptions, nativeImage, Tray } from 'electron'
import type { MenuBarIcon } from '../core/config'
import type { Core, MenuBar, MenuBarSession } from '../core/core'

// Each icon's image in the resources folder, found with its @2x next to it. macOS tints an image whose name ends in
// `Template` to suit the menu bar, light or dark.
const imageFileNames: Record<MenuBarIcon, string> = {
  monochrome: 'trayTemplate.png',
  colour: 'trayIcon.png',
}

// The menu bar icon's menu: the Open Sessions, then the actions, with the Closed Sessions in a submenu after New
// Session, disabled when there are none. Choosing an item tells `core`.
export function menuTemplate (
  menuBar: MenuBar,
  core: Pick<Core, 'menuBarSessionChosen' | 'menuBarActionChosen'>
): MenuItemConstructorOptions[] {
  const sessionItems = (sessions: MenuBarSession[]) =>
    sessions.map(({ sessionId, label }) => ({ label, click: () => core.menuBarSessionChosen(sessionId) }))
  const closedSessions: MenuItemConstructorOptions = {
    label: 'Closed Sessions',
    submenu: sessionItems(menuBar.closed),
    enabled: menuBar.closed.length > 0,
  }
  return [
    ...sessionItems(menuBar.open),
    ...(menuBar.open.length > 0 ? [{ type: 'separator' as const }] : []),
    ...menuBar.actions.flatMap(({ action, label }) => {
      const item = { label, click: () => core.menuBarActionChosen(action) }
      return action === 'newSession' ? [item, closedSessions] : [item]
    }),
  ]
}

// The menu bar icon, showing the icon in effect from `resourcesDirectory`. Its menu follows the state.
export function createMenuBarIcon (core: Core, resourcesDirectory: string) {
  const tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip('Blind')
  // The menu bar the menu was last built from, compared by value: most state changes leave it as it is.
  let builtFrom: string | undefined

  // Without its image, the icon is the app's name, so it's never missing.
  function show (icon: MenuBarIcon) {
    const image = nativeImage.createFromPath(join(resourcesDirectory, imageFileNames[icon]))
    tray.setImage(image)
    tray.setTitle(image.isEmpty() ? 'Blind' : '')
  }

  function update () {
    const menuBar = core.menuBar()
    const key = JSON.stringify(menuBar)
    if (key === builtFrom) return
    builtFrom = key
    tray.setContextMenu(Menu.buildFromTemplate(menuTemplate(menuBar, core)))
  }

  show(core.menuBarIcon())
  update()
  core.onStateChange(update)
  return {
    show,
    // Builds the menu again, e.g. after the cycle order setting changed, which isn't a change to the state.
    update,
  }
}
