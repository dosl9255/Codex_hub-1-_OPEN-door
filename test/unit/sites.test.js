'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { siteFor, isManualOnly, isSameSite, effectiveMode } = require('../../src/main/sites');
const { findChrome, parseRegistry } = require('../../src/main/chrome');

test('Claude는 설정과 관계없이 직접 붙여넣기만 한다', () => {
  for (const url of ['https://claude.ai/new', 'https://www.claude.ai/', 'https://CLAUDE.AI', 'https://claude.ai./']) {
    assert.equal(isManualOnly(url), true, url);
    assert.equal(effectiveMode({ url, openIn: 'app', sendMode: 'batch' }), 'copy');
  }
  assert.equal(isManualOnly('https://notclaude.ai'), false);
  assert.equal(effectiveMode({ url: 'https://grok.com', openIn: 'chrome', sendMode: 'batch' }), 'copy');
  assert.equal(effectiveMode({ url: 'https://grok.com', openIn: 'app', sendMode: 'batch' }), 'batch');
});

test('로그인용 외부 페이지는 같은 사이트로 보지 않는다', () => {
  assert.equal(isSameSite('https://gemini.google.com/app', 'https://accounts.google.com/x'), false);
  assert.equal(isSameSite('https://chat.openai.com', 'https://chatgpt.com/c/1'), true);
  assert.equal(isSameSite('https://www.a.com', 'https://a.com/x'), true);
  assert.equal(isSameSite('https://a.com', 'https://b.com'), false);
  assert.equal(siteFor('https://chatgpt.com.evil.com').key, 'generic');
});

test('Chrome을 지정 위치, 기본 위치, 레지스트리 순서로 찾는다', async () => {
  const env = { PROGRAMFILES: 'C:\\Program Files', LOCALAPPDATA: 'C:\\L' };
  const std = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const opt = (files, reg = null) => ({ platform: 'win32', env, exists: (f) => files.includes(f), registry: async () => reg });
  assert.equal(await findChrome('D:\\c.exe', opt(['D:\\c.exe', std])), 'D:\\c.exe');
  assert.equal(await findChrome('D:\\none.exe', opt([std])), std);
  assert.equal(await findChrome('', opt(['E:\\chrome.exe'], 'E:\\chrome.exe')), 'E:\\chrome.exe');
  assert.equal(await findChrome('', opt([])), null);
  assert.equal(parseRegistry('\r\nHKEY\r\n    (기본값)    REG_SZ    C:\\Program Files\\x\\chrome.exe\r\n'), 'C:\\Program Files\\x\\chrome.exe');
});
