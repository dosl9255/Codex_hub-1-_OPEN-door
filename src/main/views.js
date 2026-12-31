'use strict';
const { WebContentsView, session, shell } = require('electron');
const { script } = require('./page-agent');
const { siteFor, isManualOnly, isSameSite, hostOf } = require('./sites');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WORLD = 1001;
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);
const isWeb = (url) => /^https?:\/\//i.test(url);
// 구글 로그인 한 번을 여러 AI가 함께 쓰도록 로그인 공간을 하나로 둔다.
const PARTITION = 'persist:ai';
const OLD_PARTITIONS = ['top', 'right', 'bottom', 'left'];

// AI 공식 페이지를 담는 화면
class Views {
  constructor(win, getAi, { onPage, onCrash, onLogin }) {
    this.win = win;
    this.getAi = getAi;
    this.onPage = onPage;
    this.onCrash = onCrash;
    this.items = new Map();
    this.onLogin = onLogin;
    this.session = this.#open();
  }

  #open() {
    const ses = session.fromPartition(PARTITION);
    ses.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED_PERMISSIONS.has(permission)));
    ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
    let timer;
    ses.cookies.on('changed', () => { clearTimeout(timer); timer = setTimeout(this.onLogin, 300); });
    return ses;
  }

  cookies() {
    return this.session.cookies.get({});
  }

  pages() {
    return Object.fromEntries([...this.items].map(([id, i]) => [id, i.page]));
  }

  ensure(id) {
    const existing = this.items.get(id);
    if (existing) return existing;
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION, sandbox: true, contextIsolation: true,
        nodeIntegration: false, backgroundThrottling: false,
      },
    });
    const item = { view, page: { loading: true, error: '', blocked: false }, waiters: [] };
    this.items.set(id, item);
    view.setBackgroundColor('#ffffff');
    view.setBounds({ x: 0, y: 0, width: 900, height: 700 });
    view.setVisible(false);
    this.win.contentView.addChildView(view);
    this.#wire(id, item);
    this.load(id, this.getAi(id).url);
    return item;
  }

  #update(id, item, patch) {
    Object.assign(item.page, patch);
    if (this.items.get(id) !== item) return;
    this.onPage(id, item.page);
    if (!item.page.loading) for (const done of item.waiters.splice(0)) done();
  }

  #wire(id, item) {
    const wc = item.view.webContents;
    this.#guardWindows(id, item, wc);
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) this.#update(id, item, { loading: true, error: '' });
    });
    wc.on('dom-ready', () => this.#update(id, item, { loading: false }));
    wc.on('did-stop-loading', () => this.#update(id, item, { loading: false }));
    wc.on('did-fail-load', (_e, code, desc, _url, isMain) => {
      if (!isMain || code === -3) return; // -3: 다른 이동으로 취소됨
      this.#update(id, item, { loading: false, error: `페이지를 열지 못했습니다. 인터넷 연결을 확인하세요. (${desc || code})` });
    });
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      this.#update(id, item, { loading: false, error: '페이지가 예기치 않게 종료되었습니다. 새로고침하세요.' });
      this.onCrash(id, '페이지가 예기치 않게 종료되었습니다.');
    });
  }

  // 로그인 팝업은 같은 로그인 공간에서 열고, 일반 링크는 기본 브라우저로 보낸다.
  #guardWindows(id, item, wc) {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'new-window' && (isWeb(url) || url === 'about:blank')) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: this.win, autoHideMenuBar: true, width: 520, height: 720,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }
      if (isWeb(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('did-create-window', (child) => this.#guardWindows(id, item, child.webContents));
    wc.on('did-navigate', (_e, url) => {
      const rejected = hostOf(url) === 'accounts.google.com' && url.includes('/signin/rejected');
      if (rejected) this.#update(id, item, { blocked: true });
      else if (wc === item.view.webContents) this.#update(id, item, { blocked: false });
    });
  }

  load(id, url) {
    const item = this.items.get(id);
    this.#update(id, item, { loading: true, error: '' });
    item.view.webContents.loadURL(url).catch(() => { /* did-fail-load에서 처리 */ });
  }

  home(id) {
    if (this.items.has(id)) this.load(id, this.getAi(id).url);
    else this.ensure(id);
  }

  reload(id) {
    const item = this.items.get(id);
    if (!item) return void this.ensure(id);
    if (item.page.error || !item.view.webContents.getURL()) return this.home(id);
    item.view.webContents.reload();
  }

  destroy(id) {
    const item = this.items.get(id);
    if (!item) return;
    this.items.delete(id);
    this.win.contentView.removeChildView(item.view);
    item.view.webContents.close();
    for (const done of item.waiters.splice(0)) done();
  }

  layout(rects) {
    const zoom = this.win.webContents.getZoomFactor();
    const wanted = new Map(rects.map((r) => [r.id, r]));
    for (const [id, item] of this.items) {
      const r = wanted.get(id);
      const show = !!r && !item.page.error;
      if (show) {
        const scale = (v) => Math.round(v * zoom);
        item.view.setBounds({ x: scale(r.x), y: scale(r.y), width: scale(r.width), height: scale(r.height) });
      }
      item.view.setVisible(show);
    }
  }

  focus(id) {
    this.items.get(id)?.view.webContents.focus();
  }

  // 한 AI의 로그인 정보만 지운다. 공간을 함께 쓰므로 해당 사이트의 쿠키만 골라 지운다.
  async logout(ai, belongs) {
    const { cookies } = this.session;
    for (const c of await cookies.get({})) {
      if (belongs(ai, c)) await cookies.remove(`http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`, c.name).catch(() => {});
    }
    await this.session.clearStorageData({ origin: new URL(ai.url).origin });
    if (this.items.has(ai.id)) this.home(ai.id);
  }

  async logoutAll() {
    await this.session.clearStorageData();
    // 0.3.0까지 AI마다 따로 쓰던 로그인 공간도 비운다.
    for (const id of OLD_PARTITIONS) await session.fromPartition(`persist:ai-${id}`).clearStorageData();
    await this.session.clearCache();
    for (const id of this.items.keys()) this.home(id);
  }

  async flush() {
    this.session.flushStorageData();
    await this.session.cookies.flushStore();
  }

  async whenReady(id, timeout = 40000) {
    const item = this.ensure(id);
    if (item.page.error) this.reload(id);
    if (item.page.loading) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, timeout);
        item.waiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
    if (item.page.error) return { ok: false, error: item.page.error };
    if (item.page.loading) return { ok: false, error: '페이지가 너무 오래 걸립니다. 새로고침 후 다시 시도하세요.' };
    return { ok: true };
  }

  // 페이지가 스크립트 입력을 알아채지 못할 때, 키보드 입력과 같은 경로로 다시 넣는다.
  async type(id, text) {
    if (!(await this.run(id, 'select', text))?.ok) return { ok: false };
    await this.items.get(id).view.webContents.insertText(text);
    await sleep(200);
    return this.run(id, 'same', text);
  }

  // 전송 버튼을 찾지 못할 때의 마지막 방법. 질문이 그대로 남아 있으면 전송되지 않은 것으로 본다.
  async enter(id, text) {
    if (!(await this.run(id, 'focus', text))?.ok) return { ok: false };
    const wc = this.items.get(id).view.webContents;
    wc.focus();
    for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
    await sleep(1500);
    return { ok: !(await this.run(id, 'same', text))?.ok };
  }

  // 허용된 AI 페이지에서만 스크립트를 실행한다. 확인할 수 없으면 null.
  async run(id, action, text, ownDraft) {
    const item = this.items.get(id);
    const ai = this.getAi(id);
    if (!item || item.view.webContents.isDestroyed()) return null;
    const url = item.view.webContents.getURL();
    if (isManualOnly(ai.url) || isManualOnly(url)) return null;
    if (!isSameSite(ai.url, url)) return action === 'probe' && isWeb(url) ? { login: true } : null;
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, 5000, null); });
    const code = script(action, siteFor(ai.url), text, ownDraft);
    try {
      return await Promise.race([item.view.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], true), limit]);
    } catch {
      return null; // 페이지 이동 중
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { Views };
