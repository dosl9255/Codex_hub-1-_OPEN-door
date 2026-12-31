'use strict';
const path = require('node:path');
const { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, screen, shell } = require('electron');
const { ConfigStore } = require('./config');
const { Broadcaster } = require('./broadcast');
const { Views } = require('./views');
const { siteFor, isManualOnly, effectiveMode } = require('./sites');
const chrome = require('./chrome');
const { GOOGLE, belongs, isLoggedIn, loginSteps } = require('./login');

if (process.env.AI_LAUNCHER_DATA) app.setPath('userData', path.resolve(process.env.AI_LAUNCHER_DATA));

const RENDERER = path.join(__dirname, '..', 'renderer');
const APP_ICON = path.join(RENDERER, 'icons', 'app.png');
const WORK_SIZE = { single: [480, 720], settings: [640, 720], login: [520, 780] };
const COMPOSE = { width: 372, height: 236 };

// widget: 바탕화면 위젯, compose: 공용 질문 입력창, win: AI 화면·비교·설정 창
let widget, compose, win, tray, store, views, broadcaster;
let quitting = false;
let widgetSize = { width: 170, height: 210 };
let loggedIn = new Set();
const nav = { screen: 'single', current: null, panels: [] };
const aiById = (id) => store.value.ais.find((a) => a.id === id);
const windows = () => [widget, compose, win].filter((w) => w && !w.isDestroyed());
const push = (channel, ...args) => { for (const w of windows()) w.webContents.send(channel, ...args); };
const pushState = () => push('state', publicState());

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
    notice: store.takeNotice(),
    nav: { ...nav },
    widget: { ...store.value.widget },
    view: { ...store.value.view },
    login: loginSteps(ais).map(({ id, name, url, color }) => ({ id, name, url, color, done: loggedIn.has(id) })),
  };
}

function saveConfig(patch) {
  const before = store.value;
  const result = store.save(patch);
  if (result.ok) {
    for (const ai of store.value.ais) {
      const old = before.ais.find((a) => a.id === ai.id);
      if (old.url !== ai.url || old.openIn !== ai.openIn || (old.enabled && !ai.enabled)) {
        broadcaster.cancel(ai.id);
        views.destroy(ai.id);
      } else if (!ai.inBroadcast) broadcaster.cancel(ai.id);
    }
  }
  if (result.ok) {
    nav.panels = nav.panels.filter((id) => aiById(id).enabled);
    if (nav.current && !aiById(nav.current)?.enabled) nav.current = null;
    pushState();
  }
  return result;
}

async function openChrome(url) {
  const file = await chrome.findChrome(store.value.chromePath);
  if (!file) return { ok: false, notFound: true, error: 'Chrome을 찾지 못했습니다. 설정에서 Chrome 위치를 지정하세요.' };
  return chrome.launch(file, url);
}

// ---------- 창 ----------
const inside = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));
function clamp({ x, y, width, height }) {
  const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
  return { x: Math.round(inside(x, area.x, area.x + area.width - width)), y: Math.round(inside(y, area.y, area.y + area.height - height)), width, height };
}

// ---------- 한 번에 로그인 ----------
async function checkLogin() {
  const cookies = await views.cookies();
  const now = new Set(loginSteps(store.value.ais).filter((a) => isLoggedIn(a, cookies)).map((a) => a.id));
  if (now.size === loggedIn.size && [...now].every((id) => loggedIn.has(id))) return;
  const finished = nav.screen === 'login' && now.has(nav.current) && !loggedIn.has(nav.current) ? nav.current : null;
  loggedIn = now;
  pushState();
  // 로그인이 끝난 화면을 잠깐 보여준 뒤 다음으로 넘어간다.
  if (finished) setTimeout(() => { if (nav.screen === 'login' && nav.current === finished && loggedIn.has(finished)) goLogin(nextLogin(finished)); }, 1500);
}
// after 다음부터 아직 로그인하지 않은 곳. 없으면 null(마침).
function nextLogin(after) {
  const steps = loginSteps(store.value.ais);
  const from = steps.findIndex((a) => a.id === after) + 1;
  return steps.slice(from).find((a) => !loggedIn.has(a.id))?.id ?? null;
}
function goLogin(id) {
  if (id) views.home(id); // 구글 로그인이 반영되도록 새로 연다
  else views.destroy('google');
  if (nav.screen === 'login') { nav.current = id; pushState(); } else showWork({ screen: 'login', current: id });
}

// 세로로 나란히 볼 때는 AI 수에 맞춰 너비를 정한다.
function workSize() {
  const n = nav.panels.length;
  if (nav.screen !== 'compare') return WORK_SIZE[nav.screen];
  return store.value.view.layout === 'columns' || n < 3 ? [n * 420, 900, n * 300] : [1080, 820, 800];
}

// 위젯의 왼쪽과 오른쪽 중 넓은 곳. 자리가 모자라면 줄이되, 너무 작아지면 겹치는 것을 허용한다.
function besideWidget([w, h, min = w]) {
  const near = widget.getBounds();
  const area = screen.getDisplayMatching(near).workArea;
  const left = near.x - area.x, right = area.x + area.width - near.x - near.width;
  const width = Math.min(area.width, inside(Math.max(left, right) - 8, min, w));
  const height = Math.min(h, area.height);
  const x = right > left ? near.x + near.width + 8 : near.x - width - 8;
  return clamp({ x, y: Math.round(near.y + near.height / 2 - height / 2), width, height });
}

function showWork(patch) {
  const shape = () => `${nav.screen}${nav.screen === 'compare' ? nav.panels.length + store.value.view.layout : ''}`;
  const before = shape();
  Object.assign(nav, patch);
  const changed = before !== shape();
  if (!win.isVisible() || (changed && !win.isMaximized())) win.setBounds(besideWidget(workSize()));
  pushState();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleCompose(show = !compose.isVisible()) {
  if (!show) return compose.hide();
  const w = widget.getBounds();
  const area = screen.getDisplayMatching(w).workArea;
  const below = w.y + w.height;
  const y = below + COMPOSE.height <= area.y + area.height ? below : w.y - COMPOSE.height;
  compose.setBounds(clamp({ x: w.x, y, ...COMPOSE }));
  compose.show();
  compose.focus();
}

const tell = (r) => {
  if (r && !r.ok && r.error) dialog.showMessageBox({ type: 'info', title: 'AI 런처', message: r.error, buttons: ['확인'] });
  return r;
};
const setWidget = (patch) => { saveConfig({ widget: patch }); applyOnTop(); };

function menu() {
  const { widget: w, ais, shortcuts } = store.value;
  const size = (id, label) => ({ label, type: 'radio', checked: w.size === id, click: () => setWidget({ size: id }) });
  return Menu.buildFromTemplate([
    ...ais.filter((a) => a.enabled).map((a) => ({ label: a.name, click: () => handlers.openAi(a.id).then(tell) })),
    { type: 'separator' },
    { label: '공용 질문', click: () => toggleCompose(true) },
    { label: '답변 비교', enabled: ais.some((a) => a.enabled), click: () => handlers.showCompare() },
    { label: '바로가기', enabled: shortcuts.length > 0, submenu: shortcuts.map((s) => ({ label: s.name, click: () => handlers.openShortcut(s.id).then(tell) })) },
    { type: 'separator' },
    { label: '크기', submenu: [size('small', '작게'), size('medium', '보통'), size('large', '크게')] },
    { label: '항상 위에 표시', type: 'checkbox', checked: w.onTop, click: () => setWidget({ onTop: !w.onTop }) },
    { label: '한 번에 로그인', click: () => handlers.startLogin() },
    { label: '설정', click: () => showWork({ screen: 'settings' }) },
    { label: '종료', click: () => app.quit() },
  ]);
}

const handlers = {
  state: () => publicState(),
  save: (patch) => {
    // 약관 동의는 전용 요청으로만 바꾼다.
    const { ais, shortcuts, chromePath } = patch || {};
    return saveConfig({ ais, shortcuts, chromePath });
  },
  showCompare: () => {
    const all = store.value.ais.filter((a) => a.enabled).map((a) => a.id);
    if (all.length) handlers.setPanels(nav.panels.length ? nav.panels : all);
  },
  // 비교 창에 띄울 AI를 고른다. 뺀 AI도 뒤에서 답변을 계속한다.
  setPanels: (ids) => {
    const panels = store.value.ais.filter((a) => a.enabled && Array.isArray(ids) && ids.includes(a.id));
    if (!panels.length) return;
    for (const a of panels) if (a.openIn === 'app') views.ensure(a.id);
    showWork({ screen: 'compare', panels: panels.map((a) => a.id) });
  },
  setLayout: (layout) => {
    if (!store.save({ view: { layout } }).ok) return;
    if (!win.isMaximized()) win.setBounds(besideWidget(workSize()));
    pushState();
  },
  diagnose: async (id) => {
    const ai = aiById(id);
    if (!ai || isManualOnly(ai.url)) return { ok: false, error: '이 AI는 진단할 수 없습니다.' };
    const report = { app: app.getVersion(), site: siteFor(ai.url).key, status: broadcaster.statuses()[id], page: await views.run(id, 'inspect') };
    await clipboard.writeText(JSON.stringify(report, null, 1));
    return { ok: true };
  },
  openSettings: () => showWork({ screen: 'settings' }),
  toggleBar: () => { setWidget({ barOpen: !store.value.widget.barOpen }); },
  toggleCompose: () => toggleCompose(),
  closeCompose: () => toggleCompose(false),
  menu: () => menu().popup({ window: widget }),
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
  openAi: async (id) => {
    const ai = aiById(id);
    if (!ai?.enabled) return { ok: false };
    if (ai.openIn === 'chrome') return openChrome(ai.url);
    views.ensure(id);
    showWork({ screen: 'single', current: id });
    return { ok: true };
  },
  reload: (id) => { if (id === GOOGLE.id || aiById(id)?.openIn === 'app') views.reload(id); },
  home: (id) => { if (aiById(id)?.openIn === 'app') views.home(id); },
  logout: async (id) => { if (aiById(id)) { broadcaster.cancel(id); await views.logout(aiById(id), belongs); } },
  logoutAll: async () => {
    for (const a of store.value.ais) broadcaster.cancel(a.id);
    await views.logoutAll();
  },
  startLogin: async () => { await checkLogin(); goLogin(nextLogin(null)); },
  goLogin: (id) => { if (loginSteps(store.value.ais).some((a) => a.id === id)) goLogin(id); },
  skipLogin: () => { if (nav.screen === 'login') goLogin(nextLogin(nav.current)); },
  // keep: 이어서 질문할 때는 보고 있는 창 구성을 바꾸지 않는다.
  broadcast: async (prompt, ids, keep) => {
    const targets = (Array.isArray(ids) ? ids : []).filter((id) => aiById(id)?.inBroadcast && aiById(id).enabled);
    if (!store.value.autoSendAccepted && targets.some((id) => effectiveMode(aiById(id)) === 'batch')) {
      return { ok: false, needsConsent: true };
    }
    const result = broadcaster.start(prompt, targets);
    if (result.ok) showWork(keep ? {} : { screen: 'compare', panels: store.value.ais.map((a) => a.id).filter((id) => targets.includes(id)) });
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

const trusted = (event) => windows().some((w) => event.senderFrame === w.webContents.mainFrame);

function registerIpc() {
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(name, (event, ...args) => {
      if (!trusted(event)) throw new Error('허용되지 않은 요청');
      // 위젯에는 알림을 띄울 자리가 없어 대화상자로 알린다.
      return event.sender === widget.webContents ? Promise.resolve(fn(...args)).then(tell) : fn(...args);
    });
  }
  ipcMain.on('layout', (event, rects) => {
    if (event.senderFrame !== win.webContents.mainFrame || !Array.isArray(rects)) return;
    views.layout(rects.filter((r) => r && [r.x, r.y, r.width, r.height].every(Number.isFinite)));
  });
  const fromWidget = (event) => event.senderFrame === widget.webContents.mainFrame;
  ipcMain.on('widgetSize', (event, width, height) => {
    if (!fromWidget(event) || ![width, height].every((v) => Number.isInteger(v) && v > 40 && v < 1200)) return;
    widgetSize = { width, height };
    const { x, y } = widget.getBounds();
    widget.setBounds(clamp({ x, y, ...widgetSize }));
    if (!widget.isVisible()) widget.showInactive();
  });
  let grab = null;
  ipcMain.on('drag', (event, phase) => {
    if (!fromWidget(event)) return;
    const cursor = screen.getCursorScreenPoint();
    if (phase === 'start') {
      const { x, y } = widget.getBounds();
      grab = { dx: cursor.x - x, dy: cursor.y - y };
      compose.hide();
    } else if (phase === 'move' && grab) {
      // 크기를 함께 지정해야 배율이 다른 화면에서 창이 커지지 않는다.
      widget.setBounds({ x: cursor.x - grab.dx, y: cursor.y - grab.dy, ...widgetSize });
    } else if (phase === 'end' && grab) {
      grab = null;
      const b = clamp({ ...widget.getBounds(), ...widgetSize });
      widget.setBounds(b);
      store.save({ widget: { position: { x: b.x, y: b.y } } });
    }
  });
  ipcMain.on('passThrough', (event, on) => {
    // forward 옵션이 없는 Linux에서는 다시 누를 수 없게 되므로 쓰지 않는다.
    if (fromWidget(event) && process.platform !== 'linux') widget.setIgnoreMouseEvents(!!on, { forward: true });
  });
}

const WEB = { preload: path.join(__dirname, '..', 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false };

function lock(w, page) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.loadFile(path.join(RENDERER, page));
}
// 닫기를 눌러도 숨기기만 해서 로그인과 답변 진행을 유지한다.
function hideOnClose(w) {
  w.on('close', (e) => { if (!quitting) { e.preventDefault(); w.hide(); } });
}

function createWindows() {
  const popup = {
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    skipTaskbar: true, hasShadow: false, show: false, icon: APP_ICON, webPreferences: WEB,
  };
  const area = screen.getPrimaryDisplay().workArea;
  const position = store.value.widget.position || { x: area.x + area.width - 420, y: area.y + 60 };
  widget = new BrowserWindow({ ...popup, ...clamp({ ...position, ...widgetSize }), title: 'AI 런처' });
  widget.on('close', () => { if (!quitting) app.quit(); });
  compose = new BrowserWindow({ ...popup, ...COMPOSE, title: '공용 질문' });
  hideOnClose(compose);
  win = new BrowserWindow({
    width: 480, height: 720, minWidth: 380, minHeight: 420, show: false,
    title: 'AI 런처', backgroundColor: '#ffffff', icon: APP_ICON, webPreferences: WEB,
  });
  hideOnClose(win);
  applyOnTop();

  views = new Views(win, (id) => (id === GOOGLE.id ? GOOGLE : aiById(id)), {
    onLogin: () => { checkLogin().catch(() => {}); },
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
    type: (id, text) => views.type(id, text),
    enter: (id, text) => views.enter(id, text),
    countsAnswers: (id) => siteFor(aiById(id).url).answer.length > 0,
  }, (id, status) => push('status', id, status));
  checkLogin().catch(() => {});
  lock(widget, 'widget.html');
  lock(compose, 'compose.html');
  lock(win, 'index.html');

  tray = new Tray(APP_ICON);
  tray.setToolTip('AI 런처');
  tray.on('click', () => { recover(); });
  tray.on('right-click', () => tray.popUpContextMenu(menu()));
}

function applyOnTop() {
  for (const w of [widget, compose]) w.setAlwaysOnTop(store.value.widget.onTop, 'floating');
}
// 위젯이 화면 밖에 있거나 가려졌을 때 다시 보이게 한다.
function recover() {
  widget.setBounds(clamp({ ...widget.getBounds(), ...widgetSize }));
  widget.show();
  widget.moveTop();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (widget) recover(); });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    store = new ConfigStore(app.getPath('userData'));
    createWindows();
    registerIpc();
    screen.on('display-removed', recover);
    screen.on('display-metrics-changed', recover);
  });
  app.on('window-all-closed', () => app.quit());
  let flushed = false;
  app.on('before-quit', (e) => {
    quitting = true;
    if (flushed || !views) return;
    e.preventDefault();
    flushed = true;
    // 방금 한 로그인이 사라지지 않도록 저장을 마치고 종료한다.
    Promise.race([views.flush(), new Promise((r) => setTimeout(r, 2000))]).finally(() => app.quit());
  });
}
