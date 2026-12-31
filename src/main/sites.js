'use strict';

// 사이트별 선택자. 사이트 화면이 바뀌면 이 파일만 고치면 된다.
// 선택자는 앞에서부터 차례로 시도한다.
const SITES = [
  {
    key: 'chatgpt',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    // 2026년 9월 무렵 개편으로 입력창 id와 전송 버튼 testid가 없어진 화면이 있다.
    composer: ['#prompt-textarea', 'form div[contenteditable="true"]', 'div.ProseMirror[contenteditable="true"]', 'form textarea'],
    send: ['button[data-testid="send-button"]', 'button[type="submit"][aria-label="Send"]', 'button[aria-label*="Send prompt"]', 'button[aria-label*="프롬프트 보내기"]', '#composer-submit-button'],
    stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop streaming"]', 'button[aria-label*="Stop generating"]', 'button[aria-label*="스트리밍 중지"]'],
    user: ['[data-message-author-role="user"]', '[data-turn="user"]'],
    answer: ['[data-message-author-role="assistant"]', '[data-turn="assistant"]'],
    login: ['button[data-testid="login-button"]', 'input[type="password"]', 'input[type="email"]'],
  },
  {
    key: 'gemini',
    hosts: ['gemini.google.com'],
    composer: ['rich-textarea .ql-editor', 'div.ql-editor[contenteditable="true"]'],
    send: ['button.send-button:not(.stop)', 'button[aria-label*="Send message"]', 'button[aria-label*="메시지 보내기"]'],
    stop: ['button.send-button.stop', 'button[aria-label*="Stop response"]', 'button[aria-label*="대답 생성 중지"]'],
    user: ['user-query'],
    answer: ['model-response'],
    login: ['a[href*="accounts.google.com"]', 'input[type="password"]', 'input[type="email"]'],
  },
  {
    key: 'grok',
    hosts: ['grok.com'],
    composer: ['div.ProseMirror[contenteditable="true"]', 'form textarea', 'textarea'],
    send: ['button[data-testid="chat-submit"]', 'button[type="submit"]', 'button[aria-label="Submit"]', 'button[aria-label="제출"]'],
    stop: ['button[aria-label*="Stop"]', 'button[aria-label*="중지"]'],
    user: [],
    answer: ['.response-content-markdown'],
    login: ['a[href*="sign-in"]', 'input[type="password"]', 'input[type="email"]'],
  },
];

// 목록에 없는 AI용. 흔한 입력창·버튼 모양을 찾는다.
const GENERIC = {
  key: 'generic',
  hosts: [],
  composer: ['form textarea', 'textarea', '[contenteditable="true"][role="textbox"]', '[contenteditable="true"]'],
  send: ['button[data-testid*="send"]', 'button[aria-label*="Send"]', 'button[aria-label*="보내기"]', 'button[aria-label*="전송"]', 'form button[type="submit"]'],
  stop: ['button[data-testid*="stop"]', 'button[aria-label*="Stop"]', 'button[aria-label*="중지"]'],
  user: [],
  answer: [],
  login: ['input[type="password"]', 'input[type="email"]'],
};

// 약관이 자동화된 접근을 금지하는 곳. 이 페이지에서는 스크립트를 실행하지 않는다.
const MANUAL_ONLY_HOSTS = ['claude.ai', 'claude.com', 'anthropic.com'];

const matches = (host, base) => host === base || host.endsWith('.' + base);

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return ''; }
}

function isManualOnly(url) {
  const host = hostOf(url);
  return MANUAL_ONLY_HOSTS.some((h) => matches(host, h));
}

function siteFor(url) {
  const host = hostOf(url);
  return SITES.find((s) => s.hosts.some((h) => matches(host, h))) || GENERIC;
}

// 지금 열린 주소가 설정한 AI 사이트인지. 로그인용 외부 페이지에 질문을 입력하지 않기 위한 확인.
function isSameSite(configuredUrl, currentUrl) {
  const site = siteFor(configuredUrl);
  if (site !== GENERIC) return siteFor(currentUrl) === site;
  const strip = (h) => h.replace(/^www\./, '');
  const current = hostOf(currentUrl);
  return !!current && strip(current) === strip(hostOf(configuredUrl));
}

function effectiveMode(ai) {
  if (ai.openIn === 'chrome' || isManualOnly(ai.url)) return 'copy';
  return ai.sendMode;
}

module.exports = { siteFor, isManualOnly, isSameSite, effectiveMode, hostOf };
