'use strict';
const SCALE = { small: 8, medium: 10, large: 12.5 };
const MAX_SHORTCUTS = 5; // 나머지는 오른쪽 클릭 메뉴에 있다
const ANGLE = { top: 0, right: 90, bottom: 180, left: 270 };
const TONE = {
  loading: 'busy', sending: 'busy', sent: 'busy', answering: 'busy', done: 'good',
  login: 'warn', filled: 'warn', copy: 'warn', unknown: 'warn', failed: 'bad',
};
let state, dragged = false;

const at = (r, deg) => {
  const t = (deg - 90) * Math.PI / 180;
  return [100 + r * Math.cos(t), 100 + r * Math.sin(t)].map((v) => +v.toFixed(2));
};
// 고리의 1/4 조각. 조각 사이 간격(gap)은 안팎이 같다.
function segment(mid, R = 100, r = 42, gap = 1.8) {
  const o = Math.asin(gap / R) * 180 / Math.PI, i = Math.asin(gap / r) * 180 / Math.PI;
  return `M${at(R, mid - 45 + o)}A${R} ${R} 0 0 1 ${at(R, mid + 45 - o)}L${at(r, mid + 45 - i)}A${r} ${r} 0 0 0 ${at(r, mid - 45 + i)}Z`;
}
function render() {
  document.documentElement.style.fontSize = `${SCALE[state.widget.size]}px`;
  $('segments').replaceChildren(...state.ais.map((ai) => {
    if (!ai.enabled) return svgEl('path', { class: 'empty', d: segment(ANGLE[ai.id]) });
    const [x, y] = at(71, ANGLE[ai.id]);
    const [dx, dy] = at(88, ANGLE[ai.id] + 27);
    const logo = iconPath(ai);
    const g = svgEl('g', { class: 'seg', 'data-ai': ai.id, role: 'button', tabindex: 0, 'aria-label': ai.name, style: `--c:${ai.color}` },
      svgEl('title', {}, ai.name),
      svgEl('path', { class: 'face', d: segment(ANGLE[ai.id]) }),
      logo ? svgEl('path', { class: 'logo', d: logo, 'fill-rule': 'evenodd', transform: `translate(${x - 18} ${y - 18}) scale(1.5)` })
        : svgEl('text', { x, y }, firstLetter(ai.name)),
      svgEl('circle', { cx: dx, cy: dy, r: 6 }));
    const open = () => { if (!dragged) api.openAi(ai.id); };
    g.onclick = open;
    g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { dragged = false; open(); } };
    return g;
  }));
  state.ais.forEach((ai) => tone(ai.id));
  renderBar();
  // 막대 길이에 맞게 창 크기를 바꾼다.
  const f = $('frame').getBoundingClientRect(), b = $('bar').getBoundingClientRect();
  api.widgetSize(Math.ceil(Math.max(f.right, b.right + 8)), Math.ceil(f.bottom));
}

const LINES = {
  compare: 'M4 5h7v14H4zM13 5h7v14h-7z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4',
};
const item = (label, content, onclick, props = {}) => el('button', { type: 'button', title: label, 'aria-label': label, onclick, ...props }, content);
const line = (name) => svgEl('svg', { viewBox: '0 0 24 24' }, svgEl('path', { d: LINES[name] }));
function siteIcon(s) {
  const letter = el('span', { textContent: firstLetter(s.name) });
  const img = el('img', { alt: '', draggable: false });
  // 사이트 아이콘을 받으면 첫 글자 대신 보여준다.
  img.onload = () => letter.replaceWith(img);
  img.src = new URL('/favicon.ico', s.url).href;
  return letter;
}
let shortcutKey = '';
function renderBar() {
  const open = state.widget.barOpen;
  document.body.classList.toggle('folded', !open);
  $('fold').title = open ? '접기' : '펼치기';
  $('fold').setAttribute('aria-label', $('fold').title);
  const key = JSON.stringify([state.shortcuts, state.ais.some((a) => a.enabled)]);
  if (key === shortcutKey) return;
  shortcutKey = key;
  const sites = state.shortcuts.slice(0, MAX_SHORTCUTS).map((s) => item(s.name, siteIcon(s), () => api.openShortcut(s.id)));
  $('items').replaceChildren(...sites, ...(sites.length ? [el('i')] : []),
    item('답변 비교', line('compare'), () => api.showCompare(), { id: 'compareBtn', disabled: !state.ais.some((a) => a.enabled) }),
    item('설정', line('settings'), () => api.openSettings(), { id: 'settingsBtn' }));
}
function tone(id) {
  const t = TONE[state.statuses[id]?.state];
  const g = document.querySelector(`.seg[data-ai=${id}]`);
  if (!g) return; // 꺼 둔 AI
  if (t) g.dataset.tone = t; else delete g.dataset.tone;
}

// 원을 끌어 위치를 옮긴다. 조금만 움직이면 클릭으로 본다.
let from = null;
addEventListener('pointerdown', (e) => {
  dragged = false;
  if (e.button === 0) from = { x: e.screenX, y: e.screenY };
});
addEventListener('pointermove', (e) => {
  if (!from) return;
  if (!(e.buttons & 1)) { from = null; return api.drag('end'); }
  if (!dragged && Math.hypot(e.screenX - from.x, e.screenY - from.y) > 5) {
    dragged = true;
    document.body.setPointerCapture(e.pointerId);
    api.drag('start');
  }
  if (dragged) api.drag('move');
});
addEventListener('pointerup', () => {
  if (dragged) api.drag('end');
  from = null;
});
// 끌고 난 뒤의 클릭은 버튼 동작으로 이어지지 않게 막는다.
addEventListener('click', (e) => { if (dragged && e.detail) { e.stopPropagation(); e.preventDefault(); } }, true);

// 투명한 부분은 뒤에 있는 창이 눌리게 한다.
let through = false;
addEventListener('mousemove', (e) => {
  const empty = !dragged && !e.target.closest('.seg, .empty, button, #bar');
  if (empty !== through) api.passThrough(through = empty);
});
addEventListener('contextmenu', (e) => { e.preventDefault(); api.menu(); });

$('chrome').onclick = () => api.openChrome();
$('ask').onclick = () => api.toggleCompose();
$('fold').onclick = () => api.toggleBar();
api.onStatus((id, s) => { if (!state) return; if (s) state.statuses[id] = s; else delete state.statuses[id]; tone(id); });
api.onState((s) => { state = s; render(); });
api.state().then((s) => { state = s; render(); });
