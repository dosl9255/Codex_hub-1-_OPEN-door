'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync } = require('node:child_process');

// 실제 AI 사이트의 화면 구조를 흉내 낸 페이지. 실제 사이트에는 접속하지 않는다.
const STYLE = 'body{font:15px sans-serif;margin:16px;display:flex;flex-direction:column;height:calc(100vh - 32px)}main{flex:1;overflow:auto}main>*{display:block;margin:8px 0;padding:8px;border-radius:8px;background:#f1f3f2}#row{display:flex;gap:8px}#row>:first-child{flex:1;border:1px solid #bbb;padding:8px;min-height:24px}';

const LAYOUTS = {
  'chatgpt.com': {
    box: '<div id="prompt-textarea" contenteditable="true"></div>',
    send: '<button data-testid="send-button" disabled>↑</button>',
    stopAttr: ['data-testid', 'stop-button'], user: ['div', { 'data-message-author-role': 'user' }], answer: ['div', { 'data-message-author-role': 'assistant' }],
  },
  'gemini.google.com': {
    box: '<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>',
    send: '<button class="send-button" disabled>➤</button>',
    stopClass: 'stop', user: ['user-query', {}], answer: ['model-response', {}],
  },
  'grok.com': {
    box: '<div class="ProseMirror" contenteditable="true"></div>',
    send: '<button type="submit" disabled>→</button>',
    stopAttr: ['aria-label', 'Stop model response'], user: ['div', {}], answer: ['div', { class: 'response-content-markdown' }],
  },
  'claude.ai': {
    box: '<div class="ProseMirror" contenteditable="true"></div>',
    send: '<button aria-label="Send message" disabled>↑</button>',
    stopAttr: ['aria-label', 'Stop response'], user: ['div', {}], answer: ['div', {}],
  },
};

// 2026년 9월 개편 뒤로 알려진 ChatGPT 화면: 입력창 id와 전송 버튼 testid가 없고, 대화 요소에도 표시가 없다.
const NEW_CHATGPT = {
  box: '<form onsubmit="return false" style="display:contents"><div class="ProseMirror" role="textbox" contenteditable="true" style="flex:1;border:1px solid #bbb;padding:8px;min-height:24px"></div>',
  send: '<button type="submit" aria-label="Send" disabled>↑</button><button type="submit" aria-label="Start Voice">♪</button></form>',
  user: ['div', {}], answer: ['div', {}],
};

function client(layout, scenario, host) {
  const main = document.querySelector('main');
  const box = document.querySelector('[contenteditable]');
  const button = document.querySelector('#row button');
  window.__sent = [];
  window.__edits = 0;
  const add = ([tag, attrs], text) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    n.textContent = text;
    main.append(n);
    return n;
  };
  if (scenario === 'enter-only') button.style.display = 'none';
  box.addEventListener('input', () => {
    window.__edits++;
    // retype: 첫 번째 입력을 알아채지 못하는 화면
    button.disabled = scenario === 'no-button' || (scenario === 'retype' && window.__edits < 2) || !box.innerText.trim();
  });
  const submit = () => {
    if (button.disabled) return;
    const text = box.innerText;
    if (scenario === 'ignore') return;
    window.__sent.push(text);
    add(layout.user, text);
    box.textContent = '';
    if (layout.stopClass) button.classList.add(layout.stopClass);
    const old = layout.stopAttr && button.getAttribute(layout.stopAttr[0]);
    if (layout.stopAttr) button.setAttribute(...layout.stopAttr);
    setTimeout(() => {
      const a = add(layout.answer, '');
      let n = 0;
      const timer = setInterval(() => {
        a.textContent += `${host}의 모의 답변 문장 ${n + 1}입니다. `;
        if (++n < 8) return;
        clearInterval(timer);
        if (layout.stopClass) button.classList.remove(layout.stopClass);
        if (layout.stopAttr) { if (old === null) button.removeAttribute(layout.stopAttr[0]); else button.setAttribute(layout.stopAttr[0], old); }
        button.disabled = true;
      }, 250);
    }, scenario === 'slow' ? 5000 : 400);
  };
  button.addEventListener('click', submit);
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
}

const YEAR = 'Max-Age=86400; Path=/; Secure';
const LOGIN_COOKIE = {
  'accounts.google.com': `SID=1; Domain=google.com; ${YEAR}`,
  'chatgpt.com': `__Secure-next-auth.session-token=1; ${YEAR}`,
  'claude.ai': `sessionKey=1; ${YEAR}`,
  'grok.com': `sso=1; ${YEAR}`,
};

async function startMock() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-cert-'));
  const key = path.join(dir, 'k.pem'), cert = path.join(dir, 'c.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=mock'], {
    stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' },
  });
  const scenarios = {};
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const host = (req.headers.host || '').split(':')[0];
    const page = (body, headers = {}) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(`<!DOCTYPE html><meta charset="utf-8"><title>${host}</title><style>${STYLE}</style>${body}`); };
    const layout = host === 'chatgpt.com' && scenarios[host] ? NEW_CHATGPT : LAYOUTS[host];
    if (req.url === '/do-login') { res.writeHead(302, { location: '/', 'set-cookie': LOGIN_COOKIE[host] || 'auth=1; Max-Age=86400; Path=/; Secure' }); return res.end(); }
    const cookie = req.headers.cookie || '';
    if (host === 'accounts.google.com' && !/SID=/.test(cookie)) return page('<h1>Google 로그인 (모의)</h1><input type="email"><a href="/do-login">로그인</a>');
    if (!layout) return page(`<h1>${host}</h1><input type="email"><textarea></textarea>`);
    if (scenarios[host] === 'login' && !/auth=1|SID=|session-token=|sessionKey=|sso=/.test(cookie.replace(/SID=\S*/g, (m) => (host === 'gemini.google.com' ? m : '')))) return page('<h1>로그인</h1><input type="email"><a href="/do-login">로그인</a>');
    page(`<h3>${host} (모의)</h3><main></main><div id="row">${layout.box}${layout.send}</div><script>(${client})(${JSON.stringify(layout)},${JSON.stringify(scenarios[host] || '')},${JSON.stringify(host)})</script>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, scenarios, close: () => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
module.exports = { startMock };
