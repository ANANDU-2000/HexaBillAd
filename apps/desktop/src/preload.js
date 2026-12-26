'use strict'
// Bridge for the built-in launcher page. The main process ignores openCompany from any other page.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('hexabillDesktop', {
  getConfig: () => ipcRenderer.sendSync('hexabill:get-config'),
  openCompany: (url) => ipcRenderer.send('hexabill:open-company', String(url || '')),
})
