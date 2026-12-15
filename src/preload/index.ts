import { contextBridge, ipcRenderer } from 'electron'
import { type BlindApi, channels } from '../shared/ipc'

const api: BlindApi = {
  listen: (listener) => {
    ipcRenderer.on(channels.windowMessage, (_event, message) => listener(message))
  },
  cmdReleased: () => ipcRenderer.send(channels.cmdReleased),
  focusPane: (paneId) => ipcRenderer.send(channels.focusPane, paneId),
  attachPane: (paneId, size) => ipcRenderer.invoke(channels.attachPane, paneId, size),
  writeToPane: (paneId, data) => ipcRenderer.send(channels.writeToPane, paneId, data),
  resizePane: (paneId, size) => ipcRenderer.send(channels.resizePane, paneId, size),
  reportScrollback: (paneId, scrollback) => ipcRenderer.send(channels.reportScrollback, paneId, scrollback),
  reportNotification: (paneId) => ipcRenderer.send(channels.reportNotification, paneId),
  reportProgramStatus: (paneId, report) => ipcRenderer.send(channels.reportProgramStatus, paneId, report),
  reportTitle: (paneId, title) => ipcRenderer.send(channels.reportTitle, paneId, title),
  // Messages from one page arrive in order, so the main process has every report once it hears back.
  scrollbackFlushed: () => ipcRenderer.send(channels.scrollbackFlushed),
  dismissPalette: () => ipcRenderer.send(channels.dismissPalette),
  searchPalette: (query) => ipcRenderer.invoke(channels.searchPalette, query),
  choosePaletteResult: (result) => ipcRenderer.send(channels.choosePaletteResult, result),
  answerPalettePrompt: (prompt, answer) => ipcRenderer.send(channels.answerPalettePrompt, prompt, answer),
  movePalette: (position) => ipcRenderer.send(channels.movePalette, position),
  chooseActivitySidebarPane: (paneId) => ipcRenderer.send(channels.chooseActivitySidebarPane, paneId),
  searchThemes: (query) => ipcRenderer.invoke(channels.searchThemes, query),
  previewTheme: (name) => ipcRenderer.send(channels.previewTheme, name),
  searchMenuBarIcons: (query) => ipcRenderer.invoke(channels.searchMenuBarIcons, query),
  previewMenuBarIcon: (icon) => ipcRenderer.send(channels.previewMenuBarIcon, icon),
  searchActivitySounds: (query) => ipcRenderer.invoke(channels.searchActivitySounds, query),
  previewActivitySound: (sound) => ipcRenderer.send(channels.previewActivitySound, sound),
  searchBuild: (query) => ipcRenderer.invoke(channels.searchBuild, query),
  searchWorkflows: (query) => ipcRenderer.invoke(channels.searchWorkflows, query),
  searchSettings: (query) => ipcRenderer.invoke(channels.searchSettings, query),
  searchSettingValues: (setting, query) => ipcRenderer.invoke(channels.searchSettingValues, setting, query),
  saveThemeImport: () => ipcRenderer.send(channels.saveThemeImport),
  saveWorkflowImport: () => ipcRenderer.send(channels.saveWorkflowImport),
  copyText: (text) => ipcRenderer.send(channels.copyText, text),
  openableLinks: (paneId, texts) => ipcRenderer.invoke(channels.openableLinks, paneId, texts),
  openLink: (paneId, text) => ipcRenderer.send(channels.openLink, paneId, text),
  answerQuit: (confirmed) => ipcRenderer.send(channels.answerQuit, confirmed),
}

contextBridge.exposeInMainWorld('blind', api)
