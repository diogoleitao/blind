import type { MenuItemConstructorOptions } from 'electron'

// The app's own menu, in place of Electron's default. The menu bar never shows it, but its shortcuts work while Blind
// is the active app: Cmd+Q quits as Quit Blind does, and the Edit items keep their keys in text fields such as Find's.
// Keys Blind binds never reach it. `developerTools` adds Toggle Developer Tools (Cmd+Alt+I), for running from the repo,
// in a menu not titled View, to which macOS would add Enter Full Screen.
export function applicationMenuTemplate ({ developerTools }: { developerTools: boolean }): MenuItemConstructorOptions[] {
  return [
    { label: 'Blind', submenu: [{ role: 'quit' }] },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    ...(developerTools ? [{ label: 'Developer', submenu: [{ role: 'toggleDevTools' as const }] }] : []),
  ]
}
