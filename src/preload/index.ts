import { contextBridge, ipcRenderer } from 'electron'
import { type BlindApi, channels } from '../shared/ipc'

const api: BlindApi = {
  listen: (listener) => {
    ipcRenderer.on(channels.windowMessage, (_event, message) => listener(message))
  },
  // Requests from one page arrive in order, so the main process has every scrollback report once it hears that the
  // scrollback is flushed.
  send: (request) => ipcRenderer.send(channels.windowRequest, request),
  attachPane: (paneId, size) => ipcRenderer.invoke(channels.attachPane, paneId, size),
  searchPalette: (query) => ipcRenderer.invoke(channels.searchPalette, query),
  searchThemes: (query) => ipcRenderer.invoke(channels.searchThemes, query),
  searchMenuBarIcons: (query) => ipcRenderer.invoke(channels.searchMenuBarIcons, query),
  searchActivitySounds: (query) => ipcRenderer.invoke(channels.searchActivitySounds, query),
  searchBuild: (query) => ipcRenderer.invoke(channels.searchBuild, query),
  searchWorkflows: (query) => ipcRenderer.invoke(channels.searchWorkflows, query),
  searchSettings: (query) => ipcRenderer.invoke(channels.searchSettings, query),
  searchSettingValues: (setting, query) => ipcRenderer.invoke(channels.searchSettingValues, setting, query),
  openableLinks: (paneId, texts) => ipcRenderer.invoke(channels.openableLinks, paneId, texts),
}

contextBridge.exposeInMainWorld('blind', api)
