'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Broadcaster } = require('../../src/main/broadcast');

const FAST = { poll: 5, composer: 60, button: 60, confirm: 40, noAnswer: 80, total: 400, stablePolls: 2, stablePage: 4 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 가짜 AI 페이지. sent 이후의 모습은 after(경과 ms)로 정한다.
function page({ mode = 'batch', base = {}, after = () => ({}), open = { ok: true }, fill = { ok: true }, send = { ok: true }, readable = true } = {}) {
  const p = { mode, open, fill, sendResult: send, after, readable, sends: 0, sentAt: 0 };
  p.probe = () => ({ composer: true, login: false, empty: true, generating: false, canSend: true, users: 0, answers: 0, size: 0, ...base, ...(p.sentAt ? after(Date.now() - p.sentAt) : {}) });
  return p;
}
const good = (ms) => (ms < 40 ? { users: 1, generating: true } : { users: 1, answers: 1, size: 50 });

function setup(pages) {
  const log = {};
  const b = new Broadcaster({
    mode: (id) => pages[id].mode,
    open: async (id) => pages[id].open,
    probe: async (id) => pages[id].probe(),
    fill: async (id) => pages[id].fill,
    send: async (id) => { pages[id].sends++; pages[id].sentAt = Date.now(); return pages[id].sendResult; },
    type: async (id) => { pages[id].typed = true; return { ok: !!pages[id].onType }; },
    enter: async (id) => { if (!pages[id].onEnter) return { ok: false }; pages[id].sends++; pages[id].sentAt = Date.now(); return { ok: true }; },
    countsAnswers: (id) => pages[id].readable,
  }, (id, s) => (log[id] ||= []).push(s?.state ?? null), FAST);
  const until = async (id, state) => {
    for (let i = 0; i < 200; i++) { if (b.jobs.get(id)?.status.state === state) return; await wait(5); }
    assert.fail(`${id}: ${state} 상태가 되지 않음. 기록: ${log[id]}`);
  };
  return { b, log, until };
}

test('일괄 전송은 전송 확인부터 응답 완료까지 차례로 표시한다', async () => {
  const { b, log, until } = setup({ a: page({ after: good }) });
  assert.equal(b.start('질문', ['a']).ok, true);
  await until('a', 'done');
  assert.deepEqual(log.a, ['loading', 'sending', 'sent', 'answering', 'done']);
});

test('한 AI가 실패해도 나머지는 완료된다', async () => {
  const { b, until } = setup({ a: page({ open: { ok: false, error: 'x' } }), b: page({ after: good }), c: page({ mode: 'copy' }) });
  b.start('질문', ['a', 'b', 'c']);
  await Promise.all([until('a', 'failed'), until('b', 'done'), until('c', 'copy')]);
});

test('전송 근거가 없으면 확인 불가로 표시한다', async () => {
  const { b, log, until } = setup({ a: page({ base: { empty: false } }) });
  b.start('질문', ['a']);
  await until('a', 'unknown');
  assert.equal(log.a.includes('sent'), false);
  b.cancel('a');
});

test('보내는 중에는 다시 보낼 수 없어 중복 전송되지 않는다', async () => {
  const p = page({ after: good });
  const { b, until } = setup({ a: p });
  b.start('질문', ['a']);
  assert.equal(b.start('질문', ['a']).ok, false);
  assert.equal(b.retry('a').ok, false);
  await until('a', 'done');
  assert.equal(p.sends, 1);
});

test('자동 입력 실패와 전송 버튼 실패는 직접 전송으로 바뀐다', async () => {
  const { b, until } = setup({ a: page({ fill: { ok: false, reason: 'draft' } }), b: page({ base: { canSend: false } }), c: page({ base: { composer: false } }) });
  b.start('질문', ['a', 'b', 'c']);
  await Promise.all([until('a', 'copy'), until('b', 'filled'), until('c', 'copy')]);
  for (const id of ['a', 'b', 'c']) b.cancel(id);
});

test('버튼이 꺼져 있으면 다시 입력하고, 그래도 안 되면 Enter로 한 번만 보낸다', async () => {
  const a = page({ base: { canSend: false }, after: good });
  a.onType = true;
  const probe = a.probe;
  a.probe = () => ({ ...probe(), canSend: !!a.typed });
  const e = page({ base: { canSend: false }, after: good });
  e.onEnter = true;
  const { b, until } = setup({ a, e });
  b.start('질문', ['a', 'e']);
  await Promise.all([until('a', 'done'), until('e', 'done')]);
  assert.deepEqual([a.sends, e.sends], [1, 1]);
});

test('답변 요소를 못 찾아도 페이지 글자 수로 완료를 판단한다', async () => {
  const { b, log, until } = setup({ a: page({ base: { empty: false, page: 100 }, after: (ms) => ({ empty: true, page: 110 + Math.min(ms, 80) * 5 }) }) });
  b.start('질문', ['a']);
  await until('a', 'done');
  assert.deepEqual(log.a, ['loading', 'sending', 'sent', 'answering', 'done']);
});

test('로그인 페이지면 로그인 필요로 두고 질문을 유지해 다시 보낸다', async () => {
  const p = page({ after: good });
  const normal = p.probe;
  p.probe = () => ({ login: true });
  const { b, until } = setup({ a: p });
  b.start('질문', ['a']);
  await until('a', 'login');
  await wait(100);
  assert.equal(b.jobs.get('a').status.state, 'login');
  assert.equal(p.sends, 0);
  p.probe = normal;
  assert.equal(b.retry('a').ok, true);
  await until('a', 'done');
});

test('이전 답변이 나오는 중인 것을 새 전송으로 착각하지 않는다', async () => {
  const { b, log } = setup({ a: page({ base: { generating: true, users: 1, answers: 1, size: 5 } }) });
  b.start('질문', ['a']);
  await wait(150);
  assert.deepEqual(log.a, ['loading', 'sending', 'filled']);
  b.cancel('a');
});

test('직접 붙여넣는 AI는 사용자가 표시한다', async () => {
  const { b, until } = setup({ a: page({ mode: 'copy' }) });
  b.start('질문', ['a']);
  await until('a', 'copy');
  assert.equal(b.mark('a', 'marked-done').ok, false);
  assert.equal(b.mark('a', 'marked-sent').ok, true);
  assert.equal(b.mark('a', 'marked-done').ok, true);
});

test('빈 질문과 빈 대상은 거부하고 최대 4곳까지만 보낸다', () => {
  const pages = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((k) => [k, page({ mode: 'copy' })]));
  const { b } = setup(pages);
  assert.equal(b.start('  ', ['a']).ok, false);
  assert.equal(b.start('x', []).ok, false);
  b.start('x', Object.keys(pages));
  assert.equal(b.jobs.size, 4);
});
