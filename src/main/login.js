'use strict';
const { siteFor, hostOf } = require('./sites');

// 한 번에 로그인: 구글에 먼저 로그인하고, 같은 로그인 공간에서 나머지 AI를 차례로 연다.
// 버튼은 사용자가 직접 누른다. 앱은 로그인 쿠키가 생겼는지만 보고, 값은 읽지 않는다.
const GOOGLE = { id: 'google', name: 'Google', url: 'https://accounts.google.com/', color: '#5f6368', openIn: 'app', enabled: true };

const COOKIES = {
  google: { domains: ['google.com'], names: /^(__Secure-1PSID|SID)$/ },
  gemini: { domains: ['google.com'], names: /^(__Secure-1PSID|SID)$/ },
  chatgpt: { domains: ['chatgpt.com', 'openai.com'], names: /^__Secure-next-auth\.session-token(\.\d+)?$/ },
  grok: { domains: ['grok.com', 'x.ai'], names: /^sso(-rw)?$/ },
  claude: { domains: ['claude.ai', 'claude.com', 'anthropic.com'], names: /^sessionKey$/ },
};
const inDomain = (domain, base) => {
  const d = String(domain || '').replace(/^\./, '').toLowerCase();
  return d === base || d.endsWith('.' + base);
};

function ruleFor(ai) {
  if (ai.id === 'google') return COOKIES.google;
  const host = hostOf(ai.url).replace(/^www\./, '');
  const known = COOKIES.claude.domains.some((d) => inDomain(host, d)) ? COOKIES.claude : COOKIES[siteFor(ai.url).key];
  return known || { domains: [host], names: null };
}
// 로그아웃할 때 지울 쿠키인지
const belongs = (ai, cookie) => ruleFor(ai).domains.some((d) => inDomain(cookie.domain, d));
// 로그인 여부. 판단할 수 없는 AI는 false로 두고 사용자가 '다음'을 누르게 한다.
const isLoggedIn = (ai, cookies) => {
  const { names } = ruleFor(ai);
  return !!names && cookies.some((c) => names.test(c.name) && belongs(ai, c));
};
// 구글 서비스는 구글 로그인으로 함께 끝나므로 단계에서 뺀다.
const loginSteps = (ais) => [GOOGLE, ...ais.filter((a) => a.enabled && a.openIn === 'app' && ruleFor(a) !== COOKIES.gemini)];

module.exports = { GOOGLE, belongs, isLoggedIn, loginSteps };
