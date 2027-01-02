'use strict'
// HexaBill for Windows: a secure window onto the company's live HexaBill site,
// with a company picker, offline screen and automatic app updates from GitHub releases.

const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const { isAllowedAppUrl, normalizeCompanyUrl } = require('./hosts')
const { fitBounds, MIN_WIDTH, MIN_HEIGHT } = require('./window')

const config = require('../generated/app-config.json')
const BASE = config.baseDomain
const LAUNCHER = path.join(__dirname, '..', 'generated', 'launcher', 'index.html')
const ICON = path.join(__dirname, '..', 'build', 'icon.png')
const UPDATE_EVERY_MS = 4 * 60 * 60 * 1000

let win = null
let manualUpdateCheck = false

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) } catch { return {} }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch }
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
    fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2))
  } catch (err) {
    console.error('settings write failed', err)
  }
  return next
}

// ---------- navigation ----------
function isLauncherUrl(url) {
  return typeof url === 'string' && url.startsWith('file:') && url.includes('/generated/launcher/')
}

function openOutside(url) {
  try {
    const u = new URL(url)
    if (['https:', 'http:', 'mailto:', 'tel:'].includes(u.protocol)) shell.openExternal(url)
  } catch { /* ignore */ }
}

function showLauncher(query) {
  if (!win) return
  win.loadFile(LAUNCHER, query ? { query } : undefined)
}

function openCompany(url) {
  const clean = normalizeCompanyUrl(url, BASE)
  if (!clean || !win) return false
  writeSettings({ companyUrl: clean })
  win.loadURL(clean)
  return true
}

function changeCompany() {
  writeSettings({ companyUrl: null })
  showLauncher()
}

const secureChildPrefs = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
}

function guardContents(contents) {
  contents.on('will-navigate', (event, url) => {
    if (isLauncherUrl(url) || isAllowedAppUrl(url, BASE)) return
    event.preventDefault()
    openOutside(url)
  })
  contents.on('will-redirect', (event, url) => {
    if (isAllowedAppUrl(url, BASE)) return
    event.preventDefault()
    openOutside(url)
  })
  contents.setWindowOpenHandler(({ url }) => {
    // Print previews and generated documents open as blank or blob windows from the app itself.
    if (url === 'about:blank' || url.startsWith('blob:') || isAllowedAppUrl(url, BASE)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          icon: ICON,
          webPreferences: secureChildPrefs,
        },
      }
    }
    openOutside(url)
    return { action: 'deny' }
  })
}

// ---------- window ----------
function createWindow() {
  const saved = readSettings()
  const remembered = saved.bounds || {}
  const display = Number.isFinite(remembered.x) ? screen.getDisplayMatching({ x: 0, y: 0, width: 1, height: 1, ...remembered }) : screen.getPrimaryDisplay()
  win = new BrowserWindow({
    ...fitBounds(remembered, display.workArea),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    title: 'HexaBill',
    icon: ICON,
    backgroundColor: '#F2F2F7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  })
  if (saved.maximized) win.maximize()

  win.once('ready-to-show', () => win.show())
  win.on('close', () => {
    if (!win) return
    writeSettings({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })
  })
  win.on('closed', () => { win = null })

  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} HexaBillDesktop/${app.getVersion()}`)

  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    // -3 = navigation aborted (normal when the page navigates again)
    if (!isMainFrame || code === -3 || isLauncherUrl(url)) return
    showLauncher({ mode: 'offline', url: normalizeCompanyUrl(url, BASE) || readSettings().companyUrl || '', detail: desc || String(code) })
  })

  const company = normalizeCompanyUrl(saved.companyUrl, BASE)
  if (company) win.loadURL(company)
  else showLauncher()
}

// ---------- menu ----------
function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Change company…', click: changeCompany },
        { type: 'separator' },
        { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => win && win.webContents.print() },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' }, { role: 'forceReload' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
        { role: 'togglefullscreen' },
        { label: 'Developer tools', accelerator: 'CmdOrCtrl+Shift+I', click: () => win && win.webContents.toggleDevTools() },
      ],
    },
    {
      label: 'Go',
      submenu: [
        { label: 'Back', accelerator: 'Alt+Left', click: () => win && win.webContents.navigationHistory.canGoBack() && win.webContents.navigationHistory.goBack() },
        { label: 'Forward', accelerator: 'Alt+Right', click: () => win && win.webContents.navigationHistory.canGoForward() && win.webContents.navigationHistory.goForward() },
        { label: 'Home', click: () => { const c = readSettings().companyUrl; c ? openCompany(c) : showLauncher() } },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Check for updates…', click: () => checkForUpdates(true) },
        {
          label: 'About HexaBill',
          click: () => dialog.showMessageBox(win, {
            type: 'info',
            title: 'About HexaBill',
            message: `HexaBill ${app.getVersion()}`,
            detail: `Company: ${readSettings().companyUrl || 'not chosen yet'}\nThe app updates itself when a new version is released.`,
          }),
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---------- updates ----------
let autoUpdater = null
function setupUpdater() {
  if (!app.isPackaged) return
  try {
    autoUpdater = require('electron-updater').autoUpdater
  } catch (err) {
    console.error('updater unavailable', err)
    return
  }
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = console

  autoUpdater.on('update-not-available', () => {
    if (manualUpdateCheck && win) {
      dialog.showMessageBox(win, { type: 'info', message: 'HexaBill is up to date.', detail: `You have version ${app.getVersion()}.` })
    }
    manualUpdateCheck = false
  })
  autoUpdater.on('error', (err) => {
    console.error('update error', err)
    if (manualUpdateCheck && win) {
      dialog.showMessageBox(win, { type: 'warning', message: 'Could not check for updates right now.', detail: String(err && err.message ? err.message : err) })
    }
    manualUpdateCheck = false
  })
  autoUpdater.on('update-available', (info) => {
    if (manualUpdateCheck && win) {
      dialog.showMessageBox(win, { type: 'info', message: `Downloading HexaBill ${info.version}…`, detail: 'You will be asked to restart when it is ready.' })
    }
    manualUpdateCheck = false
  })
  autoUpdater.on('update-downloaded', async (info) => {
    if (!win) return
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `HexaBill ${info.version} is ready`,
      detail: 'Restart now to finish the update. If you choose Later, it installs the next time you close HexaBill.',
    })
    if (response === 0) setImmediate(() => autoUpdater.quitAndInstall(true, true))
  })

  setTimeout(() => checkForUpdates(false), 10 * 1000)
  setInterval(() => checkForUpdates(false), UPDATE_EVERY_MS)
}

function checkForUpdates(manual) {
  if (!autoUpdater) {
    if (manual && win) dialog.showMessageBox(win, { type: 'info', message: 'Updates work in the installed app only.' })
    return
  }
  manualUpdateCheck = manual
  autoUpdater.checkForUpdates().catch((err) => console.error('update check failed', err))
}

// ---------- app ----------
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  ipcMain.on('hexabill:get-config', (event) => {
    event.returnValue = {
      baseDomain: BASE,
      version: app.getVersion(),
      platform: 'windows',
      lastCompany: readSettings().companyUrl || '',
    }
  })
  ipcMain.on('hexabill:open-company', (event, url) => {
    // Only the built-in launcher page may change the saved company.
    if (!isLauncherUrl(event.senderFrame && event.senderFrame.url)) return
    openCompany(url)
  })

  app.on('web-contents-created', (_e, contents) => guardContents(contents))

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      const origin = (details && (details.requestingUrl || details.securityOrigin)) || wc.getURL()
      const allowed = ['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']
      callback(isAllowedAppUrl(origin, BASE) && allowed.includes(permission))
    })
    buildMenu()
    createWindow()
    // Turning a tablet changes the screen: keep a window that is not maximised inside it.
    screen.on('display-metrics-changed', () => {
      if (!win || win.isMaximized() || win.isFullScreen()) return
      const bounds = win.getBounds()
      win.setBounds(fitBounds(bounds, screen.getDisplayMatching(bounds).workArea))
    })
    setupUpdater()
  })

  app.on('window-all-closed', () => app.quit())
}
