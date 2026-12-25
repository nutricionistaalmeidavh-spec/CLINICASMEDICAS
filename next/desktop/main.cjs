'use strict';
/** Janela do Windows para o servidor local. Toda a regra fica no servidor; aqui só há janela e chave. */
const { app, BrowserWindow, dialog, safeStorage, shell } = require('electron');
const path = require('node:path');

// Mesma pasta do sistema antigo: no Windows, a chave que abre os dados dele mora aqui.
app.setPath('userData', process.env.PLENNUS_USER_DATA || path.join(app.getPath('appData'), 'plennus-clinic'));
app.commandLine.appendSwitch('lang', 'pt-BR');
let host, quitting = false;
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });

/** Atualização só no Windows instalado. Nada é baixado nem instalado sem a pessoa pedir. */
function updater() {
  let state = { status: 'idle', version: app.getVersion() };
  if (!app.isPackaged || process.platform !== 'win32') return null;
  const { autoUpdater: u } = require('electron-updater'), set = x => { state = { ...state, ...x }; };
  u.autoDownload = false; u.autoInstallOnAppQuit = false; u.allowPrerelease = false;
  u.on('checking-for-update', () => set({ status: 'checking' })); u.on('update-not-available', () => set({ status: 'current' })); u.on('update-available', i => set({ status: 'available', next: i.version }));
  u.on('download-progress', p => set({ status: 'downloading', percent: Math.round(p.percent) })); u.on('update-downloaded', i => set({ status: 'ready', next: i.version })); u.on('error', e => { console.error('Atualização:', e.message); set({ status: 'error' }); });
  const quiet = p => p.catch(() => {}); setTimeout(() => void quiet(u.checkForUpdates()), 30_000).unref();
  return { status: () => state, check: async () => { await quiet(u.checkForUpdates()); }, download: async () => { if (state.status === 'available') { set({ status: 'downloading', percent: 0 }); void quiet(u.downloadUpdate()); } },
    install: async () => { if (state.status !== 'ready') return; setTimeout(async () => { quitting = true; await host.close(); u.quitAndInstall(true, true); }, 800); } };
}

const web = { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, spellcheck: true };
app.whenReady().then(async () => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('A proteção de chaves do sistema operacional não está disponível neste computador.');
  const { createApp } = await import('../server/src/server.mjs'), userData = app.getPath('userData');
  host = await createApp({
    dataDir: path.join(userData, 'next'),
    protector: { kind: 'os', protect: key => safeStorage.encryptString(key.toString('base64')).toString('base64'), unprotect: data => Buffer.from(safeStorage.decryptString(Buffer.from(data, 'base64')), 'base64') },
    legacy: { dir: userData, decrypt: bytes => safeStorage.decryptString(bytes) },
    updates: updater(),
    pickFolder: async () => { const r = await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], { title: 'Pasta do backup automático', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },
  });
  const url = await host.listen(), inside = to => to === url || to.startsWith(`${url}/`);
  const harden = contents => {
    contents.on('will-navigate', (e, to) => { if (!inside(to)) e.preventDefault(); });
    contents.setWindowOpenHandler(({ url: to }) => {
      if (/^tel:[+\d]+$/.test(to) || /^https:\/\/wa\.me\/\d+\?text=/.test(to) || /^https:\/\/[a-z0-9.-]*(focusnfe\.com\.br|gov\.br)\//.test(to)) void shell.openExternal(to);
      if (inside(to)) return { action: 'allow', overrideBrowserWindowOptions: { width: 900, height: 1000, autoHideMenuBar: true, webPreferences: { ...web, plugins: true } } };
      return { action: 'deny' };
    });
  };
  app.on('web-contents-created', (_e, c) => harden(c));
  const win = new BrowserWindow({ width: 1366, height: 860, minWidth: 380, minHeight: 600, show: false, title: 'ArtiSys Clínica', icon: path.join(__dirname, 'icon.ico'), webPreferences: web });
  win.removeMenu();
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  win.once('ready-to-show', () => win.show());
  await win.loadURL(url);
}).catch(e => { dialog.showErrorBox('O ArtiSys Clínica não abriu', `${e.message}\n\nNenhum dado foi alterado.`); app.exit(1); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', e => { if (!host || quitting) return; e.preventDefault(); quitting = true; void host.close().finally(() => app.quit()); });
