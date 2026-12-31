'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { belongs, isLoggedIn, loginSteps } = require('../../src/main/login');
const { defaults } = require('../../src/main/config');

const [chatgpt, claude, grok, gemini] = defaults().ais;

test('구글이 첫 단계이고 구글 서비스는 따로 묻지 않는다', () => {
  assert.deepEqual(loginSteps(defaults().ais).map((s) => s.id), ['google', 'top', 'right', 'bottom']);
  assert.deepEqual(loginSteps([{ ...chatgpt, enabled: false }, { ...claude, openIn: 'chrome' }, grok, gemini]).map((s) => s.id), ['google', 'bottom']);
});

test('해당 사이트의 로그인 쿠키만 인정한다', () => {
  assert.equal(isLoggedIn(chatgpt, [{ name: '__Secure-next-auth.session-token.0', domain: '.chatgpt.com' }]), true);
  assert.equal(isLoggedIn(claude, [{ name: 'sessionKey', domain: '.claude.ai' }]), true);
  assert.equal(isLoggedIn(claude, [{ name: 'sessionKey', domain: '.notclaude.ai' }]), false);
  assert.equal(isLoggedIn(grok, [{ name: '_ga', domain: '.grok.com' }]), false);
  assert.equal(isLoggedIn({ id: 'top', url: 'https://my-ai.example.com' }, [{ name: 'x', domain: 'my-ai.example.com' }]), false);
});

test('로그아웃은 그 AI의 쿠키만 고른다', () => {
  assert.equal(belongs(gemini, { domain: '.google.com' }), true);
  assert.equal(belongs(chatgpt, { domain: 'auth.openai.com' }), true);
  assert.equal(belongs(chatgpt, { domain: '.google.com' }), false);
  assert.equal(belongs({ id: 'top', url: 'https://www.my-ai.com' }, { domain: '.my-ai.com' }), true);
});
