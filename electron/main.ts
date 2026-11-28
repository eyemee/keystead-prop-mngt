import { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import initSqlJs from 'sql.js';
import nodemailer from 'nodemailer';
import { CoreHost } from '../src/core/host';
import type { FileStorage, Mailer } from '../src/core/context';

const isDev = !!process.env.KEYSTEAD_DEV_URL;
let win: BrowserWindow | null = null;
let host: CoreHost;

const userData = app.getPath('userData');
const dataDir = process.env.KEYSTEAD_DATA_DIR || path.join(userData, 'data');
const dbPath = path.join(dataDir, 'keystead.db');
const filesDir = path.join(dataDir, 'files');
const backupDir = path.join(dataDir, 'backups');

for (const d of [dataDir, filesDir, backupDir]) fs.mkdirSync(d, { recursive: true });

const storage: FileStorage = {
  async save(key, bytes) { await fs.promises.writeFile(path.join(filesDir, safeKey(key)), bytes); },
  async read(key) { return new Uint8Array(await fs.promises.readFile(path.join(filesDir, safeKey(key)))); },
  async remove(key) { await fs.promises.rm(path.join(filesDir, safeKey(key)), { force: true }); },
};

function safeKey(k: string) {
  if (!/^[a-z0-9-]+$/i.test(k)) throw new Error('Invalid file key');
  return k;
}

const mailer: Mailer = {
  async send({ to, subject, html, text, from, smtp }) {
    const transport = nodemailer.createTransport({ host: smtp.host, port: Number(smtp.port) || 587, secure: !!smtp.secure, auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined });
    await transport.sendMail({ to, subject, html, text, from: from || smtp.user });
  },
};

let writing: Promise<void> = Promise.resolve();
function persist(bytes: Uint8Array) {
  writing = writing.then(async () => {
    const tmp = dbPath + '.tmp';
    await fs.promises.writeFile(tmp, bytes);
    await fs.promises.rename(tmp, dbPath);
  }).catch((e) => console.error('Failed to save database', e));
  return writing;
}

/** Keep one automatic backup per day, last 14 days. */
function dailyBackup() {
  try {
    if (!fs.existsSync(dbPath)) return;
    const name = `auto-${new Date().toISOString().slice(0, 10)}.db`;
    const target = path.join(backupDir, name);
    if (!fs.existsSync(target)) fs.copyFileSync(dbPath, target);
    const autos = fs.readdirSync(backupDir).filter((f) => f.startsWith('auto-')).sort();
    for (const f of autos.slice(0, Math.max(0, autos.length - 14))) fs.rmSync(path.join(backupDir, f), { force: true });
  } catch (e) {
    console.error('Auto-backup failed', e);
  }
}

async function initCore() {
  const wasmPath = app.isPackaged ? path.join(process.resourcesPath, 'sql-wasm.wasm') : path.join(__dirname, 'sql-wasm.wasm');
  const SQL = await initSqlJs({ locateFile: () => wasmPath });
  const data = fs.existsSync(dbPath) ? new Uint8Array(fs.readFileSync(dbPath)) : null;
  dailyBackup();
  host = new CoreHost({ SQL, data, storage, mailer, persist });
  if (!data) await host.flush();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    title: 'Keystead Property Manager',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111827' : '#f4f6f8',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:|^tel:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:') && !(isDev && url.startsWith(process.env.KEYSTEAD_DEV_URL!))) e.preventDefault();
  });
  if (isDev) win.loadURL(process.env.KEYSTEAD_DEV_URL!);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function buildMenu() {
  const send = (channel: string) => () => win?.webContents.send('menu', channel);
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        { label: 'Back up company data…', accelerator: 'CmdOrCtrl+Shift+B', click: () => backup() },
        { label: 'Restore from backup…', click: () => restore() },
        { label: 'Open data folder', click: () => shell.openPath(dataDir) },
        { type: 'separator' },
        { label: 'Print', accelerator: 'CmdOrCtrl+P', click: () => win?.webContents.print() },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'Go',
      submenu: [
        { label: 'Dashboard', accelerator: 'CmdOrCtrl+1', click: send('/') },
        { label: 'Properties', accelerator: 'CmdOrCtrl+2', click: send('/rentals/properties') },
        { label: 'Leasing', accelerator: 'CmdOrCtrl+3', click: send('/leasing/listings') },
        { label: 'Accounting', accelerator: 'CmdOrCtrl+4', click: send('/accounting/financials') },
        { label: 'Tasks', accelerator: 'CmdOrCtrl+5', click: send('/tasks') },
        { label: 'Reports', accelerator: 'CmdOrCtrl+6', click: send('/reports') },
        { label: 'Search', accelerator: 'CmdOrCtrl+K', click: send('search') },
      ],
    },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    {
      label: 'Help',
      submenu: [
        { label: 'Keyboard shortcuts', click: send('shortcuts') },
        { label: `About Keystead ${app.getVersion()}`, click: () => dialog.showMessageBox(win!, { type: 'info', title: 'About Keystead', message: 'Keystead Property Manager', detail: `Version ${app.getVersion()}\nData folder: ${dataDir}` }) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function backup() {
  if (!win) return false;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const r = await dialog.showSaveDialog(win, { title: 'Back up company data', defaultPath: path.join(app.getPath('documents'), `keystead-backup-${stamp}.keystead`), filters: [{ name: 'Keystead backup', extensions: ['keystead'] }] });
  if (r.canceled || !r.filePath) return false;
  await host.flush();
  await writing;
  // A backup bundles the database and uploaded files as JSON (portable, single file).
  const files: Record<string, string> = {};
  for (const f of fs.readdirSync(filesDir)) files[f] = fs.readFileSync(path.join(filesDir, f)).toString('base64');
  const payload = JSON.stringify({ format: 'keystead-backup', version: 1, created: new Date().toISOString(), db: Buffer.from(host.export()).toString('base64'), files });
  await fs.promises.writeFile(r.filePath, payload);
  return r.filePath;
}

async function restore() {
  if (!win) return false;
  const r = await dialog.showOpenDialog(win, { title: 'Restore from backup', properties: ['openFile'], filters: [{ name: 'Keystead backup', extensions: ['keystead', 'db'] }] });
  if (r.canceled || !r.filePaths[0]) return false;
  const confirm = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Restore backup', message: 'Replace all current company data with this backup?', detail: 'A safety copy of the current data will be saved to the backups folder first.' });
  if (confirm.response !== 0) return false;
  const raw = await fs.promises.readFile(r.filePaths[0]);
  let dbBytes: Uint8Array;
  let files: Record<string, string> = {};
  if (r.filePaths[0].endsWith('.db')) dbBytes = new Uint8Array(raw);
  else {
    const json = JSON.parse(raw.toString('utf8'));
    if (json.format !== 'keystead-backup') throw new Error('Not a Keystead backup file');
    dbBytes = new Uint8Array(Buffer.from(json.db, 'base64'));
    files = json.files || {};
  }
  fs.copyFileSync(dbPath, path.join(backupDir, `pre-restore-${Date.now()}.db`));
  host.load(dbBytes);
  for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(filesDir, safeKey(k)), Buffer.from(v, 'base64'));
  await host.flush();
  win.webContents.reload();
  return true;
}

function registerIpc() {
  ipcMain.handle('core:call', (_e, method: string, arg: any) => host.call(method, arg));
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), dataDir, platform: process.platform }));
  ipcMain.handle('app:backup', () => backup());
  ipcMain.handle('app:restore', () => restore());
  ipcMain.handle('app:openDataFolder', () => shell.openPath(dataDir));
  ipcMain.handle('app:openExternal', (_e, url: string) => { if (/^(https?|mailto|tel):/.test(url)) shell.openExternal(url); });
  ipcMain.handle('app:saveFile', async (_e, p: { name: string; data_base64: string; filters?: Electron.FileFilter[] }) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: path.join(app.getPath('downloads'), p.name), filters: p.filters });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, Buffer.from(p.data_base64, 'base64'));
    return r.filePath;
  });
  ipcMain.handle('app:openFile', async (_e, p: { name: string; data_base64: string }) => {
    const dir = path.join(app.getPath('temp'), 'keystead-open');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, path.basename(p.name).replace(/[^\w.\- ]/g, '_'));
    await fs.promises.writeFile(target, Buffer.from(p.data_base64, 'base64'));
    const err = await shell.openPath(target);
    return err || true;
  });
  ipcMain.handle('app:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return [];
    return Promise.all(r.filePaths.map(async (fp) => {
      const st = await fs.promises.stat(fp);
      if (st.size > 50 * 1024 * 1024) throw new Error(`${path.basename(fp)} is larger than 50 MB`);
      return { name: path.basename(fp), size: st.size, mime_type: mimeFor(fp), data_base64: (await fs.promises.readFile(fp)).toString('base64') };
    }));
  });
  ipcMain.handle('app:printToPDF', async (_e, p: { name: string }) => {
    const pdf = await win!.webContents.printToPDF({ printBackground: true, pageSize: 'Letter', margins: { marginType: 'default' } });
    const r = await dialog.showSaveDialog(win!, { defaultPath: path.join(app.getPath('documents'), p.name.endsWith('.pdf') ? p.name : `${p.name}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, pdf);
    shell.openPath(r.filePath);
    return r.filePath;
  });
}

function mimeFor(fp: string) {
  const ext = path.extname(fp).toLowerCase();
  return ({ '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv': 'text/csv', '.txt': 'text/plain' } as Record<string, string>)[ext] || 'application/octet-stream';
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.setAppUserModelId('com.keystead.propertymanager');
  app.whenReady().then(async () => {
    await initCore();
    registerIpc();
    buildMenu();
    createWindow();
    // re-run scheduled processing every hour while the app is open
    setInterval(() => host.call('system.runDaily', null), 60 * 60 * 1000);
  });
  app.on('window-all-closed', async () => {
    await host?.flush();
    await writing;
    app.quit();
  });
}
