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
  const labelOf = (b) => ['aria-label', 'data-testid', 'title', 'id'].map((k) => b.getAttribute(k) || '').join(' ') + ' ' + b.textContent;
  const other = /voice|dictat|speech|microphone|stop|cancel|attach|upload|음성|받아쓰기|마이크|중지|취소|첨부|업로드/i;
  // 입력창을 감싼 영역. 다른 곳(검색, 사이드바)의 버튼을 누르지 않기 위한 범위.
  const area = () => {
    if (!composer) return null;
    const form = composer.closest('form');
    if (form) return form;
    let n = composer;
    for (let i = 0; i < 7 && n.parentElement && n.parentElement !== document.body; i++) {
      n = n.parentElement;
      if (n.querySelector('button')) return n;
    }
    return null;
  };
  // 정해 둔 선택자로 못 찾으면 입력창 주변에서 이름이나 형식으로 찾는다.
  const findSend = () => {
    const known = find(site.send);
    if (known && known !== stop && !other.test(labelOf(known))) return known;
    const near = [...(area()?.querySelectorAll('button') || [])].filter((b) => visible(b) && b !== stop && !other.test(labelOf(b)));
    return near.filter((b) => /send|submit|보내기|전송|제출/i.test(labelOf(b))).pop() || near.filter((b) => b.getAttribute('type') === 'submit').pop() || null;
  };
  const same = () => !!composer && squash(read(composer)) === squash(text);
  const selectAll = () => {
    composer.focus();
    if ('value' in composer) return composer.select();
    const range = document.createRange();
    range.selectNodeContents(composer);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  };

  if (action === 'probe') {
    const answers = all(site.answer);
    const send = findSend();
    return {
      composer: !!composer,
      login: !composer && !!find(site.login),
      empty: !!composer && !squash(read(composer)),
      generating: !!stop,
      canSend: !!send && enabled(send),
      users: all(site.user).length,
      answers: answers.length,
      size: answers.length ? answers[answers.length - 1].textContent.length : 0,
      page: (document.querySelector('main') || document.body).textContent.length,
    };
  }

  if (action === 'fill') {
    if (!composer) return { ok: false, reason: 'no-composer' };
    const now = squash(read(composer));
    if (now === squash(text)) return { ok: true };
    if (now && now !== squash(ownDraft)) return { ok: false, reason: 'draft' };
    selectAll();
    document.execCommand('insertText', false, text);
    return new Promise((resolve) => setTimeout(() => {
      const el = composer.isConnected ? composer : find(site.composer);
      const ok = !!el && squash(read(el)) === squash(text);
      resolve(ok ? { ok } : { ok, reason: 'mismatch' });
    }, 150));
  }

  if (action === 'send') {
    const send = findSend();
    if (stop || !send || !enabled(send)) return { ok: false, reason: 'no-button' };
    if (!same()) return { ok: false, reason: 'changed' };
    send.click();
    return { ok: true };
  }
  if (action === 'same') return { ok: same() };
  // 우리가 넣은 질문이 그대로 있을 때만 선택하거나 커서를 둔다.
  if (action === 'select' || action === 'focus') {
    if (stop || !same()) return { ok: false };
    if (action === 'select') selectAll(); else composer.focus();
    return { ok: document.activeElement === composer };
  }
  // 문제를 찾기 위한 정보. 질문, 답변, 계정 내용은 담지 않는다.
  if (action === 'inspect') {
    const info = (b) => ({
      tag: b.tagName.toLowerCase(), id: b.id, type: b.getAttribute('type'), role: b.getAttribute('role'),
      label: b.getAttribute('aria-label'), testid: b.getAttribute('data-testid'), cls: String(b.getAttribute('class') || '').slice(0, 80),
      visible: visible(b), enabled: enabled(b),
    });
    return {
      lang: document.documentElement.lang, width: innerWidth, composer: composer && info(composer), stop: stop && info(stop), send: findSend() && info(findSend()),
      buttons: [...(area()?.querySelectorAll('button') || [])].slice(0, 15).map(info),
      users: all(site.user).length, answers: all(site.answer).length,
    };
  }
  return null;
}
/* c8 ignore stop */

const script = (action, site, text = '', ownDraft = '') =>
  `(${agent.toString()})(${[action, site, text, ownDraft].map((v) => JSON.stringify(v)).join(',')})`;

module.exports = { script };
