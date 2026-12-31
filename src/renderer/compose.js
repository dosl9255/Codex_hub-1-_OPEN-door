'use strict';
let state, off = new Set(), busy = false;
const picked = () => state.ais.filter((a) => a.enabled && a.inBroadcast && !off.has(a.id));
const error = (text) => { document.querySelector('.error').textContent = text; };

function render() {
  $('targets').replaceChildren(...state.ais.filter((a) => a.enabled && a.inBroadcast).map((a) => el('button', {
    type: 'button', color: a.color, title: a.name, 'aria-label': a.name, 'aria-pressed': !off.has(a.id), data: { ai: a.id },
    onclick: () => { if (!off.delete(a.id)) off.add(a.id); render(); },
  }, aiIcon(a))));
  const names = (mode) => picked().filter((a) => a.mode === mode).map((a) => a.name).join(', ');
  const hints = [];
  if (names('copy')) hints.push(`${names('copy')}: 질문이 복사됩니다. 직접 붙여넣어 전송하세요.`);
  if (names('fill')) hints.push(`${names('fill')}: 입력 후 전송은 직접 누르세요.`);
  $('hint').textContent = hints.join(' ') || (picked().length ? '' : '보낼 AI를 하나 이상 켜세요.');
}
function consent(show) {
  $('form').hidden = show;
  $('consent').hidden = !show;
  if (show) $('consentText').textContent = consentText(picked().filter((a) => a.mode === 'batch').map((a) => a.name).join(', '));
  (show ? $('yes') : $('prompt')).focus();
}
async function send() {
  if (busy) return;
  busy = true;
  try {
    error('');
    const r = await api.broadcast($('prompt').value, picked().map((a) => a.id));
    if (r.needsConsent) return consent(true);
    if (!r.ok) return error(r.error);
    $('prompt').value = '';
    api.closeCompose();
  } finally { busy = false; }
}
$('form').onsubmit = (e) => { e.preventDefault(); send(); };
$('yes').onclick = async () => { await api.acceptAutoSend(); consent(false); send(); };
$('no').onclick = () => consent(false);
addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'Escape') { if ($('consent').hidden) api.closeCompose(); else consent(false); }
  if (e.key === 'Enter' && e.ctrlKey && !$('form').hidden) { e.preventDefault(); send(); }
});
addEventListener('focus', () => { if ($('consent').hidden) $('prompt').focus(); });
api.onState((s) => { state = s; render(); });
api.state().then((s) => { state = s; render(); });
