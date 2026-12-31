'use strict';
const api = window.launcher;
const $ = (id) => document.getElementById(id);
const STATUS = {
  loading: ['불러오는 중', 'busy'], login: ['로그인 필요', 'warn'], sending: ['보내는 중', 'busy'],
  filled: ['입력됨 · 직접 전송하세요', 'warn'], copy: ['붙여넣고 전송하세요', 'warn'],
  sent: ['전송 확인', 'busy'], answering: ['응답 중', 'busy'], done: ['응답 완료', 'good'],
  unknown: ['확인 불가', 'warn'], failed: ['실패', 'bad'],
  'marked-sent': ['직접 확인: 전송함', 'busy'], 'marked-done': ['직접 확인: 답변 받음', 'good'],
};
const MODES = { batch: '일괄 전송', fill: '자동 입력, 전송은 직접', copy: '직접 붙여넣기' };

let state;
const ui = { screen: 'launcher', current: null, panels: [], tabbed: false, shown: null, editing: false, shortcut: null, pick: null };

// ---------- 공통 ----------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'color') node.style.setProperty('--c', v);
    else if (k === 'data') Object.assign(node.dataset, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}
const button = (text, onclick, className = 'quiet') => el('button', { type: 'button', textContent: text, onclick, className });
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
function go(screen, current = null) {
  Object.assign(ui, { screen, current });
  document.body.dataset.screen = screen;
  render();
}
async function openAi(id) {
  const ai = aiOf(id);
  if (ai.openIn === 'chrome') return report(await api.openInChrome(id));
  go('single', id);
  await api.openAi(id);
  layout();
}

function renderLauncher() {
  $('ring').querySelectorAll('.ai').forEach((n) => n.remove());
  for (const ai of state.ais) {
    $('ring').append(el('button', { className: `ai pos-${ai.id}`, color: ai.color, onclick: () => openAi(ai.id) },
      ai.name, ai.openIn === 'chrome' ? el('small', { textContent: 'Chrome으로 열림' }) : null));
  }
  $('shortcutList').replaceChildren(...state.shortcuts.map((s) =>
    button(ui.editing ? `✎ ${s.name}` : s.name, async () => (ui.editing ? editShortcut(s) : report(await api.openShortcut(s.id))))));
  $('editShortcuts').textContent = ui.editing ? '편집 끝내기' : '편집';
  $('editShortcuts').setAttribute('aria-pressed', ui.editing);
}

function renderBar() {
  const tabs = state.ais.map((ai) => el('button', { onclick: () => openAi(ai.id), 'aria-current': ui.current === ai.id ? 'page' : 'false' },
    el('span', { className: 'dot', color: ai.color }), ai.name));
  if (ui.panels.length) tabs.push(el('button', { textContent: '답변 비교', onclick: () => go('compare'), 'aria-current': ui.screen === 'compare' ? 'page' : 'false' }));
  $('tabs').replaceChildren(...tabs);
  if (ui.screen === 'single') {
    const id = ui.current;
    $('tools').replaceChildren(button('처음으로', () => api.home(id)), button('새로고침', () => api.reload(id)),
      button('Chrome으로 열기', async () => report(await api.openInChrome(id))));
  } else {
    $('tools').replaceChildren(button(ui.tabbed ? '나란히 보기' : '하나씩 보기', () => {
      ui.tabbed = !ui.tabbed;
      ui.shown = ui.panels.includes(ui.shown) ? ui.shown : ui.panels[0];
      render();
    }));
  }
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
  if (ai.openIn === 'app') actions.push(button('크게', () => openAi(ai.id)));
  return el('header', {}, el('strong', { textContent: ai.name }), badge, ...actions);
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

function renderCompare() {
  const box = $('panels');
  box.dataset.count = ui.panels.length;
  box.classList.toggle('tabbed', ui.tabbed);
  box.replaceChildren(...ui.panels.map((id) => el('section', {
    className: `panel${ui.shown === id ? ' shown' : ''}`, color: aiOf(id).color, data: { ai: id }, 'aria-label': aiOf(id).name,
  }, el('header'), el('div', { className: 'detail' }), el('div', { className: 'slot' }))));
  if (ui.tabbed) {
    $('tools').prepend(...ui.panels.map((id) => {
      const b = button(aiOf(id).name, () => { ui.shown = id; render(); });
      b.disabled = ui.shown === id;
      return b;
    }));
  }
  ui.panels.forEach(updatePanel);
}

function render() {
  if (ui.screen === 'launcher') renderLauncher();
  else renderBar();
  if (ui.screen === 'single') fillSlot($('singleView'), aiOf(ui.current));
  if (ui.screen === 'compare') renderCompare();
  layout();
}

function tick() {
  for (const t of document.querySelectorAll('.timer')) t.textContent = ` ${Math.max(0, Math.round((Date.now() - t.dataset.since) / 1000))}초`;
}
setInterval(tick, 1000);

// ---------- 공용 질문 ----------
function openCompose() {
  const choices = state.ais.filter((a) => a.inBroadcast);
  const picked = ui.pick || choices.map((a) => a.id);
  $('targets').replaceChildren(el('legend', { textContent: '보낼 AI' }), ...choices.map((a) => el('label', {},
    el('input', { type: 'checkbox', value: a.id, checked: picked.includes(a.id), onchange: composeHint }),
    el('span', { className: 'dot', color: a.color }), a.name)));
  open($('composeDialog'));
  composeHint();
  $('prompt').focus();
}
const pickedIds = () => [...$('targets').querySelectorAll(':checked')].map((i) => i.value);
function composeHint() {
  ui.pick = pickedIds();
  const by = (mode) => ui.pick.map(aiOf).filter((a) => a.mode === mode).map((a) => a.name).join(', ');
  const parts = [];
  if (by('batch')) parts.push(`${by('batch')}: 한 번에 전송합니다.`);
  if (by('fill')) parts.push(`${by('fill')}: 입력까지만 합니다. 전송은 직접 누르세요.`);
  if (by('copy')) parts.push(`${by('copy')}: 질문을 복사해 둡니다. 직접 붙여넣고 전송하세요.`);
  $('composeHint').textContent = parts.join(' ') || (state.ais.some((a) => a.inBroadcast) ? '보낼 AI를 하나 이상 선택하세요.' : '설정에서 공용 질문에 사용할 AI를 켜세요.');
}

async function send(prompt, ids) {
  let r = await api.broadcast(prompt, ids);
  if (r.needsConsent) {
    const names = ids.map(aiOf).filter((a) => a.mode === 'batch').map((a) => a.name).join(', ');
    const yes = await confirmBox('일괄 전송을 켤까요?',
      `${names} 페이지에 앱이 질문을 입력하고 전송 버튼을 누릅니다. 서비스 약관에 따라 자동 전송이 제한될 수 있고, 계정 이용에 영향을 줄 수 있습니다. 원하지 않으면 설정에서 전송 방식을 바꾸세요.`, '동의하고 보내기');
    if (!yes) return { ok: false, error: '' };
    await api.acceptAutoSend();
    r = await api.broadcast(prompt, ids);
  }
  if (r.ok) {
    ui.panels = ids;
    if (!ids.includes(ui.shown)) ui.shown = ids[0];
    Object.assign(state, await api.state());
    if (r.warning) toast(r.warning);
  }
  return r;
}

let sending = false;
async function once(fn) {
  if (sending) return;
  sending = true;
  try { await fn(); } finally { sending = false; }
}
$('composeForm').onsubmit = (e) => {
  e.preventDefault();
  once(async () => {
    const r = await send($('prompt').value, pickedIds());
    if (!r.ok) return showError($('composeDialog'), r.error);
    $('prompt').value = '';
    $('composeDialog').close();
    go('compare');
  });
};
$('follow').onsubmit = (e) => {
  e.preventDefault();
  once(async () => {
    const r = await send($('followText').value, ui.panels.filter((id) => aiOf(id).inBroadcast));
    if (!r.ok) return report(r);
    $('followText').value = '';
    render();
  });
};
for (const [box, form] of [['prompt', 'composeForm'], ['followText', 'follow']]) {
  $(box).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey && !e.isComposing) { e.preventDefault(); $(form).requestSubmit(); }
  });
}

// ---------- 설정 ----------
function openSettings() {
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
    return el('div', { className: 'aiRow', data: { id: a.id } },
      el('div', { className: 'row' }, el('label', {}, `${position} 이름`, el('input', { name: 'name', value: a.name, maxLength: 30 })), el('label', { className: 'wide' }, '주소', url)),
      el('div', { className: 'row' }, el('label', {}, '여는 곳', openIn), el('label', {}, '전송 방식', mode),
        el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'inBroadcast', checked: a.inBroadcast }), '공용 질문에 사용'),
        button('로그아웃', async () => {
          if (!await confirmBox(`${a.name}에서 로그아웃할까요?`, '이 앱에 저장된 로그인 정보를 지웁니다. 계정과 대화는 지워지지 않습니다.', '로그아웃')) return;
          await api.logout(a.id);
          toast(`${a.name} 로그인 정보를 지웠습니다.`);
        })));
  }));
  $('chromePath').value = state.chromePath;
  open($('settingsDialog'));
}
$('pickChrome').onclick = async () => { const p = await api.pickChrome(); if (p) $('chromePath').value = p; };

function applySaved(r) {
  state = { ...r.state, notice: '' };
  ui.panels = ui.panels.filter((id) => aiOf(id).inBroadcast);
  ui.pick = null;
  render();
}
$('settingsForm').onsubmit = async (e) => {
  e.preventDefault();
  const ais = [...$('aiRows').children].map((row) => {
    const f = (n) => row.querySelector(`[name=${n}]`);
    const old = aiOf(row.dataset.id);
    return {
      id: old.id, color: old.color, name: f('name').value, url: f('url').value, openIn: f('openIn').value,
      sendMode: f('sendMode').disabled ? old.sendMode : f('sendMode').value, inBroadcast: f('inBroadcast').checked,
    };
  });
  const r = await api.save({ ais, chromePath: $('chromePath').value.trim() });
  if (!r.ok) return showError($('settingsDialog'), r.errors.join('\n'));
  $('settingsDialog').close();
  applySaved(r);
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
  applySaved(r);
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
$('back').onclick = () => go('launcher');
$('chrome').onclick = async () => report(await api.openChrome());
$('openCompose').onclick = openCompose;
$('openSettings').onclick = openSettings;
$('addShortcut').onclick = () => editShortcut(null);
$('editShortcuts').onclick = () => { ui.editing = !ui.editing; render(); };

api.onStatus((id, status) => {
  if (!state) return;
  if (status) state.statuses[id] = status; else delete state.statuses[id];
  if (ui.screen === 'compare') updatePanel(id);
});
api.onPage((id, page) => {
  if (!state) return;
  const wasBlocked = state.pages[id]?.blocked;
  state.pages[id] = page;
  if (ui.screen === 'compare') updatePanel(id);
  if (ui.screen === 'single' && ui.current === id) {
    fillSlot($('singleView'), aiOf(id));
    layout();
    if (page.blocked && !wasBlocked) toast(BLOCKED);
  }
});
api.state().then((s) => {
  state = s;
  render();
  if (s.notice) toast(s.notice);
});
