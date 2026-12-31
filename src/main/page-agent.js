'use strict';

// AI 페이지 안에서 실행된다. 외부 변수를 쓰지 않는 독립 함수여야 한다.
// 답변 내용은 돌려주지 않는다. 진행 판단에 필요한 개수와 길이만 돌려준다.
/* c8 ignore start */
function agent(action, site, text, ownDraft) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const find = (list) => {
    for (const s of list) {
      const el = [...document.querySelectorAll(s)].filter(visible).pop();
      if (el) return el;
    }
    return null;
  };
  const all = (list) => {
    for (const s of list) {
      const els = document.querySelectorAll(s);
      if (els.length) return els;
    }
    return [];
  };
  const squash = (v) => String(v || '').replace(/[\s\u200b\ufeff]+/g, '');
  const read = (el) => ('value' in el ? el.value : el.innerText);
  const enabled = (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true';

  const composer = find(site.composer);
  const stop = find(site.stop);

  if (action === 'probe') {
    const answers = all(site.answer);
    const send = find(site.send);
    return {
      composer: !!composer,
      login: !composer && !!find(site.login),
      empty: !!composer && !squash(read(composer)),
      generating: !!stop,
      canSend: !!send && send !== stop && enabled(send),
      users: all(site.user).length,
      answers: answers.length,
      size: answers.length ? answers[answers.length - 1].textContent.length : 0,
    };
  }

  if (action === 'fill') {
    if (!composer) return { ok: false, reason: 'no-composer' };
    const now = squash(read(composer));
    if (now === squash(text)) return { ok: true };
    if (now && now !== squash(ownDraft)) return { ok: false, reason: 'draft' };
    composer.focus();
    if ('value' in composer) composer.select();
    else {
      const range = document.createRange();
      range.selectNodeContents(composer);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand('insertText', false, text);
    return new Promise((resolve) => setTimeout(() => {
      const el = composer.isConnected ? composer : find(site.composer);
      const ok = !!el && squash(read(el)) === squash(text);
      resolve(ok ? { ok } : { ok, reason: 'mismatch' });
    }, 150));
  }

  if (action === 'send') {
    const send = find(site.send);
    if (stop || !send || !enabled(send)) return { ok: false, reason: 'no-button' };
    if (!composer || squash(read(composer)) !== squash(text)) return { ok: false, reason: 'changed' };
    send.click();
    return { ok: true };
  }
  return null;
}
/* c8 ignore stop */

const script = (action, site, text = '', ownDraft = '') =>
  `(${agent.toString()})(${[action, site, text, ownDraft].map((v) => JSON.stringify(v)).join(',')})`;

module.exports = { script };
