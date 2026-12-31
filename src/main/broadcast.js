'use strict';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TIMING = {
  poll: 1000, composer: 20000, button: 4000, confirm: 12000,
  noAnswer: 90000, total: 15 * 60000, stablePolls: 3, stablePage: 8,
};

// 전송이 끝나기 전 단계. 이때 다시 보내면 중복 전송이 될 수 있다.
const BUSY = new Set(['loading', 'sending']);
const MARKS = { copy: ['marked-sent'], 'marked-sent': ['marked-done', 'copy'], unknown: ['marked-sent'], filled: ['marked-sent'] };

// driver: open(id) → {ok,error} · mode(id) · probe(id) · fill(id,text,ownDraft) · send(id,text)
//   type(id,text): 키보드 경로로 다시 입력 · enter(id,text): Enter로 전송
//   probe는 AI 사이트가 아닌 로그인 페이지면 {login:true}, 확인할 수 없으면 null.
class Broadcaster {
  constructor(driver, onStatus, timing = {}) {
    this.driver = driver;
    this.onStatus = onStatus;
    this.t = { ...TIMING, ...timing };
    this.jobs = new Map();
    this.prompt = '';
  }

  statuses() {
    return Object.fromEntries([...this.jobs].map(([id, j]) => [id, j.status]));
  }

  start(prompt, ids) {
    const text = String(prompt ?? '').replace(/\r\n?/g, '\n').trim();
    const targets = [...new Set(ids)].slice(0, 4);
    if (!text) return { ok: false, error: '질문을 입력하세요.' };
    if (!targets.length) return { ok: false, error: '질문을 보낼 AI를 선택하세요.' };
    if (targets.some((id) => BUSY.has(this.jobs.get(id)?.status.state))) {
      return { ok: false, error: '아직 보내는 중인 AI가 있습니다. 잠시 후 다시 보내세요.' };
    }
    this.prompt = text;
    // 이번에 고르지 않은 AI의 이전 상태는 지운다.
    for (const id of [...this.jobs.keys()]) if (!targets.includes(id)) this.cancel(id);
    for (const id of targets) this.#launch(id, text);
    return { ok: true };
  }

  retry(id) {
    const job = this.jobs.get(id);
    if (!job) return { ok: false, error: '다시 보낼 질문이 없습니다.' };
    if (BUSY.has(job.status.state)) return { ok: false, error: '이미 보내는 중입니다.' };
    this.#launch(id, job.text);
    return { ok: true };
  }

  mark(id, state) {
    const job = this.jobs.get(id);
    if (!job || !MARKS[job.status.state]?.includes(state)) return { ok: false };
    job.cancelled = true;
    this.#set(id, job, state, '', true);
    return { ok: true };
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.cancelled = true;
    this.jobs.delete(id);
    this.onStatus(id, null);
  }

  // 페이지가 멈추거나 닫혔을 때
  fail(id, detail) {
    const job = this.jobs.get(id);
    if (!job || ['done', 'marked-done'].includes(job.status.state)) return;
    job.cancelled = true;
    this.#set(id, job, 'failed', detail, true);
  }

  #launch(id, text) {
    const prev = this.jobs.get(id);
    if (prev) prev.cancelled = true;
    const job = { text, cancelled: false, ownDraft: prev?.ownDraft || '', status: null, startedAt: Date.now() };
    this.jobs.set(id, job);
    this.#set(id, job, 'loading');
    this.#run(id, job).catch((e) => this.#set(id, job, 'failed', e.message));
  }

  #set(id, job, state, detail = '', force = false) {
    if ((job.cancelled && !force) || this.jobs.get(id) !== job) return;
    if (job.status?.state === state && job.status.detail === detail) return;
    job.status = { state, detail, startedAt: job.startedAt, at: Date.now() };
    this.onStatus(id, job.status);
  }

  async #waitFor(job, ms, check) {
    const end = Date.now() + ms;
    for (;;) {
      if (job.cancelled) return null;
      const value = await check();
      if (value) return value;
      if (Date.now() >= end) return null;
      await sleep(Math.min(this.t.poll, 500));
    }
  }

  async #run(id, job) {
    const { driver, t } = this;
    const mode = driver.mode(id);
    const opened = await driver.open(id);
    if (job.cancelled) return;
    if (mode === 'copy') {
      this.#set(id, job, 'copy', opened.ok ? '' : opened.error);
      return;
    }
    if (!opened.ok) return this.#set(id, job, 'failed', opened.error);

    let last = null, seen = 0;
    const ready = await this.#waitFor(job, t.composer, async () => {
      last = await driver.probe(id);
      // 로그인 화면은 입력창보다 먼저 잠깐 보일 수 있어 끝까지 기다리되 상태는 바로 알린다.
      if (last?.login) this.#set(id, job, 'login');
      // 불러오는 중에 잠깐 나타난 입력창에 넣지 않도록 두 번 이어서 보일 때까지 기다린다.
      seen = last?.composer ? seen + 1 : 0;
      return seen > 1 ? last : null;
    });
    if (job.cancelled) return;
    if (!ready) {
      if (last?.login) return this.#set(id, job, 'login');
      return this.#set(id, job, 'copy', '입력창을 찾지 못했습니다.');
    }

    const filled = await driver.fill(id, job.text, job.ownDraft);
    if (job.cancelled) return;
    if (!filled?.ok) {
      const why = filled?.reason === 'draft' ? '입력창에 작성 중인 글이 있어 덮어쓰지 않았습니다.' : '자동 입력에 실패했습니다.';
      return this.#set(id, job, 'copy', why);
    }
    job.ownDraft = job.text;

    if (mode === 'batch') {
      this.#set(id, job, 'sending');
      let p = null;
      const button = () => this.#waitFor(job, t.button, async () => {
        p = (await driver.probe(id)) || p;
        return p?.canSend && !p.generating ? p : null;
      });
      let can = await button();
      if (!can && !job.cancelled && !p?.generating && (await driver.type(id, job.text))?.ok) can = await button();
      if (job.cancelled) return;
      const clicked = can ? await driver.send(id, job.text) : { ok: false };
      if (job.cancelled) return;
      // 결과를 받지 못했다면(null) 눌렸을 수도 있으므로 다시 시도하지 않는다.
      const pressed = !clicked || clicked.ok || (!p?.generating && (await driver.enter(id, job.text))?.ok);
      if (job.cancelled) return;
      if (pressed) {
        job.ownDraft = '';
        return this.#watch(id, job, can || p || ready, true);
      }
      this.#set(id, job, 'filled', '전송 버튼을 누르지 못했습니다.');
    } else {
      this.#set(id, job, 'filled');
    }
    return this.#watch(id, job, ready, false);
  }

  // 전송과 응답의 근거를 확인한다. 근거가 없으면 '확인 불가'로 둔다.
  async #watch(id, job, before, clicked) {
    const { t } = this;
    const begin = Date.now();
    let sentAt = 0, sawGenerating = false, stable = 0, size = -1, page = 0, pageGrew = false;
    // 이전 질문의 답변이 아직 나오는 중이면, 그것을 이번 질문의 전송 근거로 삼지 않는다.
    let oldAnswer = before.generating;
    while (!job.cancelled && Date.now() - begin < t.total) {
      const p = await this.driver.probe(id);
      if (job.cancelled) return;
      if (p && !p.generating) oldAnswer = false;
      if (p && !p.login) {
        const grew = p.answers > before.answers;
        if (!sentAt && ((p.generating && !oldAnswer) || grew || p.users > before.users || (clicked && p.composer && p.empty))) {
          sentAt = Date.now();
          page = p.page;
          job.ownDraft = '';
          this.#set(id, job, 'sent');
        }
        if (sentAt) {
          // 답변 요소를 못 찾는 화면에서는 페이지 글자 수가 늘어나는지로 대신 판단한다.
          pageGrew ||= !grew && p.page > page + 40;
          if (p.generating || (grew && p.size > 0) || pageGrew) this.#set(id, job, 'answering');
          sawGenerating ||= p.generating;
          const now = grew ? p.size : p.page;
          const quiet = !p.generating && now === size && (grew ? now > 0 : sawGenerating || pageGrew);
          stable = quiet ? stable + 1 : 0;
          size = now;
          if (stable >= (grew || sawGenerating ? t.stablePolls : t.stablePage)) {
            const readable = this.driver.countsAnswers(id);
            if (grew || pageGrew || !readable) return this.#set(id, job, 'done');
            return this.#set(id, job, 'unknown', '전송됐지만 답변을 확인하지 못했습니다.');
          }
        }
      }
      if (clicked && !sentAt && Date.now() - begin > t.confirm) {
        this.#set(id, job, 'unknown', '전송됐는지 확인하지 못했습니다. 화면을 확인하세요.');
      }
      if (sentAt && job.status.state === 'sent' && Date.now() - sentAt > t.noAnswer) {
        this.#set(id, job, 'unknown', '전송됐지만 답변이 시작되지 않았습니다.');
      }
      await sleep(t.poll);
    }
    if (sentAt || clicked) this.#set(id, job, 'unknown', '오래 걸려 상태 확인을 멈췄습니다. 화면을 확인하세요.');
  }
}

module.exports = { Broadcaster, BUSY };
