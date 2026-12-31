'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore, normalizeUrl, validate, defaults } = require('../../src/main/config');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-'));

test('주소를 정리하고 위험한 주소는 거부한다', () => {
  assert.equal(normalizeUrl('naver.com'), 'https://naver.com/');
  assert.equal(normalizeUrl(' http://a.com/x '), 'http://a.com/x');
  assert.equal(normalizeUrl('localhost:3000'), 'https://localhost:3000/');
  for (const bad of ['', 'hello', 'javascript:alert(1)', 'data:text/html,x', 'file:///c:/x', '--flag', 'https://u:p@a.com']) {
    assert.equal(normalizeUrl(bad), null, bad);
  }
});

test('저장한 설정을 다시 읽는다', () => {
  const dir = tmp();
  const store = new ConfigStore(dir);
  const ais = store.value.ais.map((a) => (a.id === 'left' ? { ...a, name: 'Perplexity', url: 'perplexity.ai' } : a));
  assert.equal(store.save({ ais }).ok, true);
  const again = new ConfigStore(dir).value.ais.find((a) => a.id === 'left');
  assert.equal(again.name, 'Perplexity');
  assert.equal(again.url, 'https://perplexity.ai/');
});

test('잘못된 값이 있으면 아무것도 저장하지 않는다', () => {
  const store = new ConfigStore(tmp());
  const r = store.save({ ais: store.value.ais.map((a) => ({ ...a, url: 'x' })) });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 4);
  assert.deepEqual(store.value, defaults());
});

test('손상된 설정은 보관하고 기본값으로 시작한다', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'config.json'), '{ broken');
  const store = new ConfigStore(dir);
  assert.deepEqual(store.value, defaults());
  assert.match(store.notice, /손상/);
  assert.equal(fs.readdirSync(dir).some((f) => f.includes('broken')), true);
});

test('이전 버전 설정에 없는 항목은 기본값으로 채운다', () => {
  const old = defaults();
  for (const a of old.ais) delete a.enabled;
  delete old.view;
  const { config, errors } = validate(old);
  assert.deepEqual(errors, []);
  assert.deepEqual(config, defaults());
  assert.equal(validate({ ais: [{ ...old.ais[2], enabled: false }] }).config.ais[2].enabled, false);
});

test('바로가기는 겹치는 id를 거부하고 삭제할 수 있다', () => {
  assert.equal(validate({ shortcuts: [{ id: 'a', name: 'A', url: 'a.com' }, { id: 'a', name: 'B', url: 'b.com' }] }).errors.length, 1);
  assert.deepEqual(validate({ shortcuts: [] }).config.shortcuts, []);
});
