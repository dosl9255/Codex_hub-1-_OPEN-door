'use strict';
const path = require('node:path');
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, shell } = require('electron');
const { ConfigStore } = require('./config');
const { Broadcaster } = require('./broadcast');
const { Views } = require('./views');
const { siteFor, isManualOnly, effectiveMode } = require('./sites');
const chrome = require('./chrome');

if (process.env.AI_LAUNCHER_DATA) app.setPath('userData', path.resolve(process.env.AI_LAUNCHER_DATA));

let win, store, views, broadcaster;
const aiById = (id) => store.value.ais.find((a) => a.id === id);
const push = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); };

async function copyPrompt() {
  try { await clipboard.writeText(broadcaster.prompt); return { ok: true }; } catch { return { ok: false, error: '질문을 복사하지 못했습니다. ‘질문 복사’를 다시 눌러 주세요.' }; }
}

function publicState() {
  const { ais, shortcuts, chromePath } = store.value;
  return {
    ais: ais.map((a) => ({ ...a, manualOnly: isManualOnly(a.url), mode: effectiveMode(a) })),
    shortcuts, chromePath,
    statuses: broadcaster.statuses(),
    pages: views.pages(),
    prompt: broadcaster.prompt,
    notice: store.notice,
  };
}

function saveConfig(patch) {
  const before = store.value;
  const result = store.save(patch);
  if (result.ok) {
    for (const ai of store.value.ais) {
      const old = before.ais.find((a) => a.id === ai.id);
      if (old.url !== ai.url || old.openIn !== ai.openIn) {
        broadcaster.cancel(ai.id);
        views.destroy(ai.id);
      } else if (!ai.inBroadcast) broadcaster.cancel(ai.id);
    }
  }
  return { ...result, state: publicState() };
}

async function openChrome(url) {
  const file = await chrome.findChrome(store.value.chromePath);
  if (!file) return { ok: false, notFound: true, error: 'Chrome을 찾지 못했습니다. 설정에서 Chrome 위치를 지정하세요.' };
  return chrome.launch(file, url);
}

const handlers = {
  state: () => publicState(),
  save: (patch) => {
    // 약관 동의는 전용 요청으로만 바꾼다.
    const { ais, shortcuts, chromePath } = patch || {};
    return saveConfig({ ais, shortcuts, chromePath });
  },
  acceptAutoSend: () => saveConfig({ autoSendAccepted: true }),
  openChrome: () => openChrome(),
  openInChrome: (id) => (aiById(id) ? openChrome(aiById(id).url) : { ok: false }),
  pickChrome: async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Chrome 실행 파일 선택', properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: '실행 파일', extensions: ['exe'] }] : [],
    });
    return r.canceled ? null : r.filePaths[0];
  },
  openShortcut: async (id) => {
    const item = store.value.shortcuts.find((s) => s.id === id);
    if (!item) return { ok: false, error: '바로가기를 찾지 못했습니다.' };
    try { await shell.openExternal(item.url); return { ok: true }; } catch { return { ok: false, error: '브라우저를 열지 못했습니다.' }; }
  },
  openAi: (id) => { if (aiById(id)?.openIn === 'app') views.ensure(id); },
  reload: (id) => { if (aiById(id)?.openIn === 'app') views.reload(id); },
  home: (id) => { if (aiById(id)?.openIn === 'app') views.home(id); },
  logout: async (id) => { if (aiById(id)) { broadcaster.cancel(id); await views.logout(id); } },
  broadcast: async (prompt, ids) => {
    const targets = (Array.isArray(ids) ? ids : []).filter((id) => aiById(id)?.inBroadcast);
    if (!store.value.autoSendAccepted && targets.some((id) => effectiveMode(aiById(id)) === 'batch')) {
      return { ok: false, needsConsent: true };
    }
    const result = broadcaster.start(prompt, targets);
    if (result.ok && targets.some((id) => effectiveMode(aiById(id)) === 'copy')) {
      const copied = await copyPrompt();
      if (!copied.ok) return { ...result, warning: copied.error };
    }
    return result;
  },
  retry: (id) => broadcaster.retry(id),
  mark: (id, state) => broadcaster.mark(id, state),
  copyPrompt,
};

function registerIpc() {
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(name, (event, ...args) => {
      if (event.senderFrame !== win.webContents.mainFrame) throw new Error('허용되지 않은 요청');
      return fn(...args);
    });
  }
  ipcMain.on('layout', (event, rects) => {
    if (event.senderFrame !== win.webContents.mainFrame || !Array.isArray(rects)) return;
    views.layout(rects.filter((r) => r && [r.x, r.y, r.width, r.height].every(Number.isFinite)));
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 900, minHeight: 640,
    title: 'AI 런처', backgroundColor: '#eef1ef', show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  views = new Views(win, aiById, {
    onPage: (id, page) => push('page', id, page),
    onCrash: (id, detail) => broadcaster.fail(id, detail),
  });
  broadcaster = new Broadcaster({
    mode: (id) => effectiveMode(aiById(id)),
    open: async (id) => {
      if (aiById(id).openIn === 'chrome') return { ok: true };
      const result = await views.whenReady(id);
      if (result.ok && effectiveMode(aiById(id)) === 'copy') views.focus(id);
      return result;
    },
    probe: (id) => views.run(id, 'probe'),
    fill: (id, text, ownDraft) => views.run(id, 'fill', text, ownDraft),
    send: (id, text) => views.run(id, 'send', text),
    countsAnswers: (id) => siteFor(aiById(id).url).answer.length > 0,
  }, (id, status) => push('status', id, status));
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    store = new ConfigStore(app.getPath('userData'));
    createWindow();
    registerIpc();
  });
  app.on('window-all-closed', () => app.quit());
  let flushed = false;
  app.on('before-quit', (e) => {
    if (flushed || !views) return;
    e.preventDefault();
    flushed = true;
    // 방금 한 로그인이 사라지지 않도록 저장을 마치고 종료한다.
    Promise.race([views.flush(), new Promise((r) => setTimeout(r, 2000))]).finally(() => app.quit());
  });
}
