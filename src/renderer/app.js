'use strict';
const STATUS = {
  loading: ['불러오는 중', 'busy'], login: ['로그인 필요', 'warn'], sending: ['보내는 중', 'busy'],
  filled: ['입력됨 · 직접 전송하세요', 'warn'], copy: ['붙여넣고 전송하세요', 'warn'],
  sent: ['전송 확인', 'busy'], answering: ['응답 중', 'busy'], done: ['응답 완료', 'good'],
  unknown: ['확인 불가', 'warn'], failed: ['실패', 'bad'],
  'marked-sent': ['직접 확인: 전송함', 'busy'], 'marked-done': ['직접 확인: 답변 받음', 'good'],
};
const MODES = { batch: '일괄 전송', fill: '자동 입력, 전송은 직접', copy: '직접 붙여넣기' };

let state;
const ui = { screen: 'single', current: null, panels: [], shortcut: null };

// ---------- 공통 ----------
const aiOf = (id) => state.ais.find((a) => a.id === id);

let toastTimer;
function toast(text) {
  // AI 화면은 앱 화면 위에 놓이므로 알림이 보이는 동안 잠시 숨긴다.
  $('toast').textContent = text;
  $('toast').classList.add('on');
  layout();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').classList.remove('on'); layout(); }, 3500);
}
const report = (r) => { if (r && !r.ok && r.error) toast(r.error); return r; };

function confirmBox(title, text, yes) {
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmYes').textContent = yes;
  const box = $('confirmDialog');
  open(box);
  return new Promise((resolve) => {
    box.returnValue = '';
    $('confirmYes').onclick = () => box.close('yes');
    $('confirmNo').onclick = () => box.close();
    box.addEventListener('close', () => resolve(box.returnValue === 'yes'), { once: true });
  });
}
function open(dialog) {
  const error = dialog.querySelector('.error');
  if (error) error.textContent = '';
  if (!dialog.open) dialog.showModal();
  layout();
}
const showError = (dialog, text) => { dialog.querySelector('.error').textContent = text; };

// ---------- AI 화면 위치 ----------
function layout() {
  const covered = document.querySelector('dialog[open]') || $('toast').classList.contains('on');
  const rects = covered ? [] : [...document.querySelectorAll('[data-view]')].map((node) => {
    const r = node.getBoundingClientRect();
    return { id: node.dataset.view, x: r.x, y: r.y, width: r.width, height: r.height };
  }).filter((r) => r.width > 0 && r.height > 0);
  api.layout(rects);
}
new ResizeObserver(layout).observe(document.body);
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('close', layout);
  d.querySelector('[data-close]')?.addEventListener('click', () => d.close());
}

function fillSlot(node, ai) {
  node.replaceChildren();
  delete node.dataset.view;
  const page = state.pages[ai.id];
  if (ai.openIn === 'chrome') {
    node.append(el('div', { textContent: `${ai.name}은(는) Chrome 창에서 사용합니다.` }),
      button('Chrome으로 열기', async () => report(await api.openInChrome(ai.id)), 'primary'));
  } else if (page?.error) {
    node.append(el('div', { textContent: page.error }), button('새로고침', () => api.reload(ai.id), 'primary'));
  } else {
    node.textContent = '불러오는 중…';
    node.dataset.view = ai.id;
  }
}

// ---------- 화면 ----------
// 어떤 화면을 보여줄지는 main이 정한다(위젯에서도 열 수 있으므로).
const openAi = async (id) => report(await api.openAi(id));

const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', reload: 'M20 5v6h-6M4 19v-6h6M19 11a7.5 7.5 0 0 0-13-4M5 13a7.5 7.5 0 0 0 13 4',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', columns: 'M3 4h4v16H3zM10 4h4v16h-4zM17 4h4v16h-4z',
};
function tool(name, label, onclick) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return el('button', { type: 'button', className: 'tool', title: label, 'aria-label': label, onclick }, svg);
}

// 비교 화면에서는 아이콘을 눌러 보고 싶은 AI만 켜고 끈다.
function togglePanel(id) {
  const next = ui.panels.includes(id) ? ui.panels.filter((x) => x !== id) : [...ui.panels, id];
  if (!next.length) return toast('AI를 하나 이상 켜 두세요.');
  api.setPanels(next);
}

// 로그인 단계. 누르면 그 단계로 간다.
function renderLogin() {
  $('tabs').replaceChildren(...state.login.map((s, i) => el('button', {
    className: 'step', data: { step: s.id }, onclick: () => api.goLogin(s.id), 'aria-current': ui.current === s.id ? 'step' : 'false',
  }, el('b', { textContent: s.done ? '✓' : i + 1, className: s.done ? 'done' : '' }), s.name)));
  const now = state.login.find((s) => s.id === ui.current);
  $('tools').replaceChildren(...(now ? [button(now.done ? '다음' : '건너뛰기', () => api.skipLogin())] : []));
  const left = state.login.filter((s) => !s.done).map((s) => s.name).join(', ');
  $('loginGuide').textContent = !now ? '' : state.pages[now.id]?.blocked ? '구글이 앱 안 로그인을 막았습니다. 이 방법은 쓸 수 없으니 각 AI에서 이메일로 로그인하세요.'
    : now.done ? `${now.name} 로그인이 확인됐습니다.`
      : now.id === 'google' ? '구글에 한 번만 로그인하세요. 끝나면 다음 AI로 넘어갑니다.' : `‘Google로 계속하기’를 누르고 계정을 고르세요. 끝났는데 넘어가지 않으면 ‘건너뛰기’를 누르세요.`;
  if (now) fillSlot($('loginView'), { ...now, openIn: 'app' });
  else {
    delete $('loginView').dataset.view;
    $('loginView').replaceChildren(el('strong', { textContent: left ? '로그인 단계를 마쳤습니다.' : '모두 로그인했습니다.' }),
      el('div', { textContent: left ? `로그인이 확인되지 않은 곳: ${left}. 위에서 눌러 다시 열 수 있습니다.` : '이제 위젯에서 바로 질문하세요.' }));
  }
}

function renderBar() {
  const compare = ui.screen === 'compare';
  $('tabs').replaceChildren(...state.ais.filter((a) => a.enabled).map((ai) => el('button', {
    className: 'aiTab', color: ai.color, 'aria-label': ai.name, data: { ai: ai.id },
    title: compare ? `${ai.name} ${ui.panels.includes(ai.id) ? '숨기기' : '보이기'}` : ai.name,
    onclick: () => (compare ? togglePanel(ai.id) : openAi(ai.id)),
    ...(compare ? { 'aria-pressed': ui.panels.includes(ai.id) } : { 'aria-current': ui.screen === 'single' && ui.current === ai.id ? 'page' : 'false' }),
  }, aiIcon(ai))));
  const tools = [];
  if (ui.screen === 'single' && ui.current) {
    const id = ui.current;
    tools.push(tool('home', '처음으로', () => api.home(id)), tool('reload', '새로고침', () => api.reload(id)),
      tool('external', 'Chrome으로 열기', async () => report(await api.openInChrome(id))));
  }
  if (compare) {
    for (const [name, label] of [['columns', '세로로 나란히'], ['grid', '바둑판']]) {
      const b = tool(name, label, () => api.setLayout(name));
      b.setAttribute('aria-pressed', state.view.layout === name);
      tools.push(b);
    }
  } else if (state.ais.some((a) => a.enabled)) tools.push(tool('columns', '답변 비교', () => api.showCompare()));
  $('tools').replaceChildren(...tools);
}

const BLOCKED = "구글이 앱 안 로그인을 막았습니다. 이메일로 로그인하거나, 설정에서 여는 곳을 'Chrome'으로 바꾸세요.";

function panelHeader(ai) {
  const s = state.statuses[ai.id];
  const [label, tone] = STATUS[s?.state] || ['대기', ''];
  const badge = el('span', { className: 'badge', data: { tone } });
  badge.append(label);
  if (['loading', 'sending', 'sent', 'answering'].includes(s?.state)) badge.append(el('span', { className: 'timer', data: { since: s.startedAt } }));
  const mark = (to) => () => api.mark(ai.id, to);
  const actions = [];
  if (['copy', 'filled', 'unknown', 'failed', 'login'].includes(s?.state)) actions.push(button('질문 복사', async (e) => { const b = e.currentTarget; if (report(await api.copyPrompt()).ok) b.textContent = '복사됨'; }));
  if (['copy', 'filled', 'unknown'].includes(s?.state)) actions.push(button('전송함', mark('marked-sent')));
  if (s?.state === 'marked-sent') actions.push(button('답변 받음', mark('marked-done')));
  if (['login', 'failed', 'unknown'].includes(s?.state) || (s?.state === 'copy' && ai.mode !== 'copy')) {
    actions.push(button('다시 시도', async () => {
      if (s.state !== 'login' && !await confirmBox('다시 보낼까요?', `${ai.name}에 이미 전송됐다면 같은 질문이 한 번 더 전송됩니다. 화면을 먼저 확인하세요.`, '다시 보내기')) return;
      report(await api.retry(ai.id));
    }));
  }
  const failed = ['filled', 'unknown', 'failed'].includes(s?.state) || (s?.state === 'copy' && ai.mode !== 'copy');
  if (failed && ai.mode === 'batch') actions.push(button('진단 복사', async (e) => {
    const b = e.currentTarget;
    if (report(await api.diagnose(ai.id)).ok) b.textContent = '복사됨';
  }));
  if (ai.openIn === 'app') actions.push(button('크게', () => openAi(ai.id)));
  return el('header', {}, aiIcon(ai), el('strong', { textContent: ai.name }), badge, ...actions);
}

function panelDetail(ai) {
  const s = state.statuses[ai.id];
  if (state.pages[ai.id]?.blocked) return BLOCKED;
  if (s?.state === 'copy') {
    const how = ai.openIn === 'chrome' ? 'Chrome에서 입력창을 누르고 Ctrl+V, Enter' : '입력창을 누르고 Ctrl+V, Enter';
    return ai.mode === 'copy' ? `질문을 복사해 두었습니다. ${how}를 누르세요.` : `${s.detail} ‘질문 복사’를 누른 뒤 ${how}를 누르세요.`;
  }
  if (s?.state === 'login') return '아래 화면에서 로그인한 뒤 ‘다시 시도’를 누르세요. 질문은 그대로 남아 있습니다.';
  return s?.detail || '';
}

function updatePanel(id) {
  const panel = document.querySelector(`.panel[data-ai="${id}"]`);
  if (!panel) return;
  const ai = aiOf(id);
  panel.classList.toggle('attention', state.statuses[id]?.state === 'copy');
  panel.querySelector('header').replaceWith(panelHeader(ai));
  panel.querySelector('.detail').textContent = panelDetail(ai);
  panel.querySelector('.detail').hidden = !panelDetail(ai);
  fillSlot(panel.querySelector('.slot'), ai);
  tick();
  layout();
}

const followIds = () => ui.panels.filter((id) => aiOf(id).inBroadcast);

function renderCompare() {
  const box = $('panels');
  box.dataset.count = ui.panels.length;
  box.dataset.layout = state.view.layout;
  box.replaceChildren(...ui.panels.map((id) => el('section', {
    className: 'panel', color: aiOf(id).color, data: { ai: id }, 'aria-label': aiOf(id).name,
  }, el('header'), el('div', { className: 'detail' }), el('div', { className: 'slot' }))));
  const names = followIds().map((id) => aiOf(id).name).join(', ');
  $('followText').placeholder = names ? `${names}에 이어서 질문하기` : '설정에서 공용 질문에 사용할 AI를 켜세요';
  ui.panels.forEach(updatePanel);
}

function render() {
  document.body.dataset.screen = ui.screen;
  if (ui.screen === 'login') renderLogin();
  else renderBar();
  if (ui.screen === 'single') {
    if (ui.current) fillSlot($('singleView'), aiOf(ui.current));
    else { delete $('singleView').dataset.view; $('singleView').textContent = '위에서 AI를 고르세요.'; }
  }
  if (ui.screen === 'compare') renderCompare();
  layout();
}

function tick() {
  for (const t of document.querySelectorAll('.timer')) t.textContent = ` ${Math.max(0, Math.round((Date.now() - t.dataset.since) / 1000))}초`;
}
setInterval(tick, 1000);

// ---------- 공용 질문 ----------
async function send(prompt, ids) {
  let r = await api.broadcast(prompt, ids, true);
  if (r.needsConsent) {
    const names = ids.map(aiOf).filter((a) => a.mode === 'batch').map((a) => a.name).join(', ');
    const yes = await confirmBox('일괄 전송을 켤까요?',
      consentText(names), '동의하고 보내기');
    if (!yes) return { ok: false, error: '' };
    await api.acceptAutoSend();
    r = await api.broadcast(prompt, ids, true);
  }
  return r;
}

let sending = false;
async function once(fn) {
  if (sending) return;
  sending = true;
  try { await fn(); } finally { sending = false; }
}
$('follow').onsubmit = (e) => {
  e.preventDefault();
  once(async () => {
    const r = await send($('followText').value, followIds());
    if (!r.ok) return report(r);
    $('followText').value = '';
  });
};
$('followText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.ctrlKey && !e.isComposing) { e.preventDefault(); $('follow').requestSubmit(); }
});

// ---------- 설정 ----------
function fillSettings() {
  showError($('settingsForm'), '');
  $('aiRows').replaceChildren(...state.ais.map((a) => {
    const options = (map, value) => Object.entries(map).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === value }));
    const url = el('input', { name: 'url', value: a.url });
    const openIn = el('select', { name: 'openIn' }, ...options({ app: '앱 안', chrome: 'Chrome' }, a.openIn));
    const mode = el('select', { name: 'sendMode' }, ...options(MODES, a.mode === 'copy' && a.manualOnly ? 'copy' : a.sendMode));
    const position = { top: '위', right: '오른쪽', bottom: '아래', left: '왼쪽' }[a.id];
    const lock = () => {
      const manual = /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/.test(url.value.trim().replace(/^https?:\/\//i, '').split(/[/:?#]/)[0].toLowerCase());
      mode.disabled = manual || openIn.value === 'chrome';
      mode.title = manual ? 'Claude는 약관상 자동 접근이 금지되어 직접 붙여넣기만 지원합니다.' : '';
      if (mode.disabled) mode.value = 'copy';
    };
    url.oninput = openIn.onchange = lock;
    lock();
    return el('div', { className: 'aiRow', color: a.color, data: { id: a.id } },
      el('div', { className: 'row' }, el('label', {}, `${position} 이름`, el('input', { name: 'name', value: a.name, maxLength: 30 })), el('label', { className: 'wide' }, '주소', url)),
      el('div', { className: 'row' }, el('label', {}, '여는 곳', openIn), el('label', {}, '전송 방식', mode)),
      el('div', { className: 'row checks' }, el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'enabled', checked: a.enabled }), '위젯에 표시'),
        el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'inBroadcast', checked: a.inBroadcast }), '공용 질문에 사용'), el('span', { className: 'grow' }),
        button('로그아웃', async () => {
          if (!await confirmBox(`${a.name}에서 로그아웃할까요?`, `이 앱에 저장된 ${/(^|\.)google\.com$/.test(new URL(a.url).hostname) ? '구글' : a.name} 로그인 정보를 지웁니다. 다른 AI의 로그인과 대화는 그대로 있습니다.`, '로그아웃')) return;
          await api.logout(a.id);
          toast(`${a.name} 로그인 정보를 지웠습니다.`);
        })));
  }));
  $('chromePath').value = state.chromePath;
}
// 바로가기는 바로 저장되므로, 저장 전인 다른 입력을 지우지 않도록 따로 그린다.
function fillShortcuts() {
  $('shortcutList').replaceChildren(...state.shortcuts.map((s) => button(s.name, () => editShortcut(s))),
    button('+ 추가', () => editShortcut(null)));
}
$('startLogin').onclick = () => api.startLogin();
$('logoutAll').onclick = async () => {
  if (!await confirmBox('모든 AI에서 로그아웃할까요?', '이 앱에 저장된 구글과 AI 로그인 정보를 모두 지웁니다. 계정과 대화는 지워지지 않습니다.', '모두 로그아웃')) return;
  await api.logoutAll();
  toast('로그인 정보를 모두 지웠습니다.');
};
$('pickChrome').onclick = async () => { const p = await api.pickChrome(); if (p) $('chromePath').value = p; };

$('settingsForm').onsubmit = async (e) => {
  e.preventDefault();
  const ais = [...$('aiRows').children].map((row) => {
    const f = (n) => row.querySelector(`[name=${n}]`);
    const old = aiOf(row.dataset.id);
    return {
      id: old.id, color: old.color, name: f('name').value, url: f('url').value, openIn: f('openIn').value,
      sendMode: f('sendMode').disabled ? old.sendMode : f('sendMode').value, inBroadcast: f('inBroadcast').checked, enabled: f('enabled').checked,
    };
  });
  const r = await api.save({ ais, chromePath: $('chromePath').value.trim() });
  if (!r.ok) return showError($('settingsForm'), r.errors.join('\n'));
  fillSettings();
  toast('저장했습니다.');
};

// ---------- 바로가기 ----------
function editShortcut(item) {
  ui.shortcut = item;
  $('shortcutName').value = item?.name || '';
  $('shortcutUrl').value = item?.url || '';
  $('deleteShortcut').hidden = !item;
  open($('shortcutDialog'));
}
async function saveShortcuts(shortcuts) {
  const r = await api.save({ shortcuts });
  if (!r.ok) return showError($('shortcutDialog'), r.errors.join('\n'));
  $('shortcutDialog').close();
}
$('shortcutForm').onsubmit = (e) => {
  e.preventDefault();
  const next = { id: ui.shortcut?.id || crypto.randomUUID(), name: $('shortcutName').value, url: $('shortcutUrl').value };
  saveShortcuts(ui.shortcut ? state.shortcuts.map((s) => (s.id === next.id ? next : s)) : [...state.shortcuts, next]);
};
$('deleteShortcut').onclick = async () => {
  const { id, name } = ui.shortcut;
  if (await confirmBox('바로가기를 삭제할까요?', name, '삭제')) saveShortcuts(state.shortcuts.filter((s) => s.id !== id));
};

// ---------- 시작 ----------
api.onStatus((id, status) => {
  if (!state) return;
  if (status) state.statuses[id] = status; else delete state.statuses[id];
  if (ui.screen === 'compare') updatePanel(id);
});
api.onPage((id, page) => {
  if (!state) return;
  const wasBlocked = state.pages[id]?.blocked;
  state.pages[id] = page;
  if (ui.screen === 'login' && ui.current === id) render();
  if (ui.screen === 'compare') updatePanel(id);
  if (ui.screen === 'single' && ui.current === id) {
    fillSlot($('singleView'), aiOf(id));
    layout();
    if (page.blocked && !wasBlocked) toast(BLOCKED);
  }
});
function apply(s) {
  const entering = s.nav.screen === 'settings' && ui.screen !== 'settings';
  state = s;
  Object.assign(ui, { screen: s.nav.screen, current: s.nav.current, panels: s.nav.panels });
  if (entering) fillSettings();
  if (ui.screen === 'settings') fillShortcuts();
  render();
  if (s.notice) toast(s.notice);
}
api.onState(apply);
api.state().then(apply);
