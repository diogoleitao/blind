import { contextBridge, ipcRenderer } from 'electron'
import { type BlindApi, channels } from '../shared/ipc'

const api: BlindApi = {
  onSessionView: (listener) => {
    ipcRenderer.on(channels.sessionView, (_event, view) => listener(view))
  },
  onWindowSettings: (listener) => {
    ipcRenderer.on(channels.windowSettings, (_event, settings) => listener(settings))
  },
  onShowSessionBanner: (listener) => {
    ipcRenderer.on(channels.showSessionBanner, (_event, label) => listener(label))
  },
  onShowSessionSwitcher: (listener) => {
    ipcRenderer.on(channels.showSessionSwitcher, (_event, view) => listener(view))
  },
  onHideSessionSwitcher: (listener) => {
    ipcRenderer.on(channels.hideSessionSwitcher, () => listener())
  },
  cmdReleased: () => ipcRenderer.send(channels.cmdReleased),
  onClosePalette: (listener) => {
    ipcRenderer.on(channels.closePalette, () => listener())
  },
  focusPane: (paneId) => ipcRenderer.send(channels.focusPane, paneId),
  attachPane: (paneId, size) => ipcRenderer.invoke(channels.attachPane, paneId, size),
  writeToPane: (paneId, data) => ipcRenderer.send(channels.writeToPane, paneId, data),
  resizePane: (paneId, size) => ipcRenderer.send(channels.resizePane, paneId, size),
  onPaneData: (listener) => {
    ipcRenderer.on(channels.paneData, (_event, paneId, data) => listener(paneId, data))
  },
  reportScrollback: (paneId, scrollback) => ipcRenderer.send(channels.reportScrollback, paneId, scrollback),
  reportNotification: (paneId) => ipcRenderer.send(channels.reportNotification, paneId),
  reportProgramStatus: (paneId, report) => ipcRenderer.send(channels.reportProgramStatus, paneId, report),
  reportTitle: (paneId, title) => ipcRenderer.send(channels.reportTitle, paneId, title),
  // Messages from one page arrive in order, so the main process has every report once it hears back.
  onFlushScrollback: (listener) => {
    ipcRenderer.on(channels.flushScrollback, () => {
      listener()
      ipcRenderer.send(channels.scrollbackFlushed)
    })
  },
  onOpenPalette: (listener) => {
    ipcRenderer.on(channels.openPalette, () => listener())
  },
  dismissPalette: () => ipcRenderer.send(channels.dismissPalette),
  searchPalette: (query) => ipcRenderer.invoke(channels.searchPalette, query),
  choosePaletteResult: (result) => ipcRenderer.send(channels.choosePaletteResult, result),
  onPalettePrompt: (listener) => {
    ipcRenderer.on(channels.promptPalette, (_event, prompt) => listener(prompt))
  },
  answerPalettePrompt: (prompt, answer) => ipcRenderer.send(channels.answerPalettePrompt, prompt, answer),
  onPalettePosition: (listener) => {
    ipcRenderer.on(channels.palettePosition, (_event, position) => listener(position))
  },
  movePalette: (position) => ipcRenderer.send(channels.movePalette, position),
  onToggleActivitySidebar: (listener) => {
    ipcRenderer.on(channels.toggleActivitySidebar, () => listener())
  },
  chooseActivitySidebarPane: (paneId) => ipcRenderer.send(channels.chooseActivitySidebarPane, paneId),
  onTheme: (listener) => {
    ipcRenderer.on(channels.applyTheme, (_event, theme) => listener(theme))
  },
  onPickTheme: (listener) => {
    ipcRenderer.on(channels.pickTheme, () => listener())
  },
  searchThemes: (query) => ipcRenderer.invoke(channels.searchThemes, query),
  previewTheme: (name) => ipcRenderer.send(channels.previewTheme, name),
  onPickMenuBarIcon: (listener) => {
    ipcRenderer.on(channels.pickMenuBarIcon, (_event, icon) => listener(icon))
  },
  searchMenuBarIcons: (query) => ipcRenderer.invoke(channels.searchMenuBarIcons, query),
  previewMenuBarIcon: (icon) => ipcRenderer.send(channels.previewMenuBarIcon, icon),
  onPickActivitySound: (listener) => {
    ipcRenderer.on(channels.pickActivitySound, (_event, sound) => listener(sound))
  },
  searchActivitySounds: (query) => ipcRenderer.invoke(channels.searchActivitySounds, query),
  previewActivitySound: (sound) => ipcRenderer.send(channels.previewActivitySound, sound),
  onPickBuild: (listener) => {
    ipcRenderer.on(channels.pickBuild, () => listener())
  },
  searchBuild: (query) => ipcRenderer.invoke(channels.searchBuild, query),
  onPickWorkflow: (listener) => {
    ipcRenderer.on(channels.pickWorkflow, () => listener())
  },
  searchWorkflows: (query) => ipcRenderer.invoke(channels.searchWorkflows, query),
  onPickSetting: (listener) => {
    ipcRenderer.on(channels.pickSetting, () => listener())
  },
  searchSettings: (query) => ipcRenderer.invoke(channels.searchSettings, query),
  searchSettingValues: (setting, query) => ipcRenderer.invoke(channels.searchSettingValues, setting, query),
  onShowBanner: (listener) => {
    ipcRenderer.on(channels.showBanner, (_event, text) => listener(text))
  },
  onShowThemeImport: (listener) => {
    ipcRenderer.on(channels.showThemeImport, (_event, themeImport) => listener(themeImport))
  },
  saveThemeImport: () => ipcRenderer.send(channels.saveThemeImport),
  onShowWorkflowImport: (listener) => {
    ipcRenderer.on(channels.showWorkflowImport, (_event, workflowImport) => listener(workflowImport))
  },
  saveWorkflowImport: () => ipcRenderer.send(channels.saveWorkflowImport),
  onFindInPane: (listener) => {
    ipcRenderer.on(channels.findInPane, (_event, paneId) => listener(paneId))
  },
  onClearScreen: (listener) => {
    ipcRenderer.on(channels.clearScreen, (_event, paneId) => listener(paneId))
  },
  onCopy: (listener) => {
    ipcRenderer.on(channels.copy, () => listener())
  },
  copyText: (text) => ipcRenderer.send(channels.copyText, text),
  onShowCopyBanner: (listener) => {
    ipcRenderer.on(channels.showCopyBanner, () => listener())
  },
  onPaste: (listener) => {
    ipcRenderer.on(channels.paste, (_event, text) => listener(text))
  },
  openableLinks: (paneId, texts) => ipcRenderer.invoke(channels.openableLinks, paneId, texts),
  openLink: (paneId, text) => ipcRenderer.send(channels.openLink, paneId, text),
  onAskQuit: (listener) => {
    ipcRenderer.on(channels.askQuit, (_event, asked) => listener(asked))
  },
  answerQuit: (confirmed) => ipcRenderer.send(channels.answerQuit, confirmed),
}

contextBridge.exposeInMainWorld('blind', api)
