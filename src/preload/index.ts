import { contextBridge, ipcRenderer } from 'electron'
import { type BlindApi, channels } from '../shared/ipc'

const api: BlindApi = {
  listen: (listener) => {
    ipcRenderer.on(channels.windowMessage, (_event, message) => listener(message))
  },
  // Requests from one page arrive in order, so the main process has every scrollback report once it hears that the
  // scrollback is flushed.
  send: (request) => ipcRenderer.send(channels.windowRequest, request),
  ask: (query) => ipcRenderer.invoke(channels.windowQuery, query),
}

contextBridge.exposeInMainWorld('blind', api)
