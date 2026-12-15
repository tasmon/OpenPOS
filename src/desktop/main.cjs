// OpenPOS Desktop — Electron main process.
// The renderer is the offline build in this folder, loaded from file://. Keep
// the app name ("OpenPOS Desktop") and the file:// origin unchanged: local data
// (IndexedDB) lives under that profile and origin.
const { app, BrowserWindow, Menu, shell, session } = require('electron');
const path = require('node:path');

const INDEX = path.join(__dirname, 'index.html');
let mainWindow = null;

function isExternalUrl(url) {
  return /^(https?:|mailto:)/i.test(url);
}

function openExternal(url) {
  if (isExternalUrl(url)) shell.openExternal(url).catch(error => console.error('Could not open link', error));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    title: 'OpenPOS Desktop',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#f4f5f7',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Links with target=_blank (GitHub, donations) open in the system browser
  // instead of a bare Electron window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });

  // Never let the app window itself navigate away from OpenPOS; there is no
  // back button, so the user would be stranded.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file:') && url.split('#')[0].split('?')[0] === mainWindow.webContents.getURL().split('#')[0].split('?')[0]) return;
    event.preventDefault();
    openExternal(url);
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(INDEX);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [isMac ? { role: 'close' } : { role: 'quit', label: 'Exit' }] },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools', label: 'Developer tools' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'OpenPOS on GitHub', click: () => openExternal('https://github.com/tasmon/OpenPOS') },
        { label: 'Report a problem', click: () => openExternal('https://github.com/tasmon/OpenPOS/issues') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  // A second copy would share the same local database; focus the first one instead.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    // Only the camera (barcode scanning) may be requested; deny everything else.
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
      const mediaTypes = details && Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
      callback(permission === 'media' && mediaTypes.every(type => type === 'video'));
    });
    buildMenu();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', event => event.preventDefault());
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
