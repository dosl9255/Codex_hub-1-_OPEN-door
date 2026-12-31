'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { startMock } = require('./mock-server');

const root = path.join(__dirname, '..', '..');
const out = path.join(root, 'test-output');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HOSTS = { top: 'chatgpt.com', right: 'claude.ai', bottom: 'grok.com', left: 'gemini.google.com' };

async function until(what, fn, ms = 40000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await wait(200);
  }
  throw new Error(`시간 초과: ${what} (마지막 값: ${JSON.stringify(last)})`);
}

// 서로 독립된 묶음. 인자로 골라 따로 실행할 수 있다: node test/e2e/run.js failure
const PARTS = ['flow', 'failure', 'chatgpt', 'login', 'settings'];

async function run(part) {
  fs.mkdirSync(out, { recursive: true });
  const mock = await startMock();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-e2e-'));
  let app, widget, compose, ui; // ui: 작업 창(AI 화면·비교·설정)
  const errors = [];

  async function launch() {
    const args = [root, '--ignore-certificate-errors', '--no-proxy-server', `--host-resolver-rules=MAP * 127.0.0.1:${mock.port}`];
    if (process.platform === 'linux') args.push('--no-sandbox');
    app = await _electron.launch({ args, executablePath: require('electron'), env: { ...process.env, AI_LAUNCHER_DATA: data } });
    await app.firstWindow();
    const find = (name) => until(name, () => app.windows().find((w) => w.url().endsWith(name)));
    [widget, compose, ui] = [await find('widget.html'), await find('compose.html'), await find('index.html')];
    for (const w of [widget, compose, ui]) {
      w.on('pageerror', (e) => errors.push(e.message));
      // 바로가기 아이콘은 모의 환경에서 받을 수 없으므로 내려받기 실패는 제외한다.
      w.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); });
    }
    await widget.waitForSelector('.seg');
    await until('위젯 표시', () => shown('widget'));
  }
  const shown = (page) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()
    .find((w) => w.webContents.getURL().endsWith(`${name}.html`)).isVisible(), page);
  const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .find((w) => w.webContents.getURL().endsWith('widget.html')).getBounds());
  const names = () => widget.locator('.seg').evaluateAll((n) => n.map((x) => x.getAttribute('aria-label')));
  const openAi = (id) => widget.locator(`.seg[data-ai=${id}] .face`).click();
  // AI 화면 안에서 코드를 실행한다(테스트 확인용).
  const inAi = (host, code) => app.evaluate(({ webContents }, a) => {
    const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().includes('//' + a.host));
    return wc ? wc.executeJavaScript(a.code) : null;
  }, { host, code });
  const badge = (id) => ui.locator(`.panel[data-ai=${id}] .badge`).innerText();
  const isBadge = (id, text) => until(`${id} → ${text}`, async () => (await badge(id)).includes(text));
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).contentView.children
    .filter((v) => v.webContents && v.getVisible()).map((v) => ({ url: v.webContents.getURL(), ...v.getBounds() })).filter((v) => !v.url.startsWith('file:')));
  const shot = async (name) => {
    await wait(500);
    const png = await app.evaluate(async ({ desktopCapturer, screen }) => {
      const { width, height } = screen.getPrimaryDisplay().size;
      const [s] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
      return s?.thumbnail.toPNG().toString('base64');
    });
    if (png) fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(png, 'base64'));
  };
  const ask = async (text, ids) => {
    if (!await shown('compose')) await widget.click('#ask');
    await until('질문창', () => shown('compose'));
    for (const id of Object.keys(HOSTS)) {
      const b = compose.locator(`#targets [data-ai=${id}]`);
      if ((await b.getAttribute('aria-pressed') === 'true') !== ids.includes(id)) await b.click();
    }
    await compose.fill('#prompt', text);
    await compose.click('#send');
  };
  const step = async (name, fn) => {
    try { await fn(); console.log(`✔ ${name}`); } catch (e) { await shot(`실패-${part}`).catch(() => {}); e.message = `${name}: ${e.message}`; throw e; }
  };

  try {
    await launch();
    if (part === 'flow') {
      await step('시작하면 작은 위젯만 보이고 글씨가 없다', async () => {
        assert.deepEqual(await names(), ['ChatGPT', 'Claude', 'Grok', 'Gemini']);
        assert.equal(await widget.locator('#wheel').innerText(), '');
        const { width, height } = await bounds();
        assert.ok(width < 420 && height < 240, `${width}x${height}`);
        assert.equal(await shown('index'), false);
        assert.equal(await shown('compose'), false);
        await shot('1-위젯');
      });

      await step('막대를 접고 펼치면 창 크기도 바뀐다', async () => {
        const wide = (await bounds()).width;
        await widget.click('#fold');
        await until('접힘', async () => (await bounds()).width < wide - 80);
        await widget.click('#fold');
        await until('펼침', async () => (await bounds()).width === wide);
      });

      await step('공용 질문 버튼을 눌러야 질문창이 뜨고, 다시 누르면 닫힌다', async () => {
        await widget.click('#ask');
        await until('열림', () => shown('compose'));
        await widget.click('#ask');
        await until('닫힘', async () => !await shown('compose'));
      });

      await step('개별 AI를 앱 안에서 열고, 닫아도 앱은 유지된다', async () => {
        await openAi('top');
        await until('ChatGPT 화면', async () => await shown('index') && (await views()).some((v) => v.url.includes('chatgpt.com') && v.width > 400 && v.height > 500));
        await shot('2-개별AI');
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html')).close());
        await until('숨김', async () => !await shown('index'));
        assert.equal(await shown('widget'), true);
      });

      const question = '첫 줄 질문입니다\n둘째 줄 "따옴표" <b>태그</b> \\ ${x}';
      await step('첫 일괄 전송은 동의를 받는다', async () => {
        await ask(question, ['top', 'right', 'bottom', 'left']);
        await compose.waitForSelector('#consent:not([hidden])');
        await wait(300);
        assert.deepEqual(await inAi('chatgpt.com', 'window.__sent'), []);
        await shot('3-공용질문');
        await compose.click('#yes');
        await ui.waitForSelector('#compare .panel');
        const [w, near] = [await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('index.html')).getBounds()), await bounds()];
        if (near.x >= 820) assert.ok(w.x + w.width <= near.x, '비교 창이 위젯을 가림');
      });

      await step('세 곳에 한 번씩 전송되고 응답 완료까지 표시된다', async () => {
        await Promise.all(['top', 'bottom', 'left'].map((id) => isBadge(id, '응답 완료')));
        for (const id of ['top', 'bottom', 'left']) {
          const sent = await inAi(HOSTS[id], 'window.__sent');
          assert.equal(sent.length, 1, id);
          assert.equal(sent[0].replace(/\s+/g, ' ').trim(), question.replace(/\s+/g, ' '), id);
        }
        assert.equal((await views()).length, 4);
      });

      await step('Claude는 건드리지 않고, 붙여넣으면 전송된다', async () => {
        assert.match(await badge('right'), /붙여넣고 전송/);
        assert.equal(await inAi('claude.ai', 'window.__edits + window.__sent.length'), 0);
        assert.equal(await app.evaluate(async ({ clipboard }) => (await clipboard.readText()).replace(/\r/g, "")), question);
        await shot('4-비교');
        await app.evaluate(({ webContents }) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('//claude.ai'));
          wc.focus();
          return wc.executeJavaScript("document.querySelector('[contenteditable]').focus()").then(() => wc.paste());
        });
        await until('붙여넣기', async () => (await inAi('claude.ai', "document.querySelector('[contenteditable]').innerText")).includes('첫 줄'));
        await inAi('claude.ai', "document.querySelector('#row button').click()");
        await ui.click('.panel[data-ai=right] >> text=전송함');
        await isBadge('right', '직접 확인: 전송함');
        await ui.click('.panel[data-ai=right] >> text=답변 받음');
        await isBadge('right', '직접 확인: 답변 받음');
      });

      await step('비교 창을 세로 줄과 바둑판으로 바꾸고, 보고 싶은 AI만 띄운다', async () => {
        const row = async () => { const v = await views(); return { n: v.length, cols: new Set(v.map((x) => x.x)).size, tall: v.every((x) => x.height > x.width) }; };
        assert.deepEqual(await row(), { n: 4, cols: 4, tall: true });
        await ui.click('#tools [aria-label=바둑판]');
        await until('바둑판', async () => (await row()).cols === 2);
        await shot('4-바둑판');
        await ui.click('#tools [aria-label="세로로 나란히"]');
        await until('세로', async () => (await row()).cols === 4);
        await ui.click('.aiTab[data-ai=bottom]');
        await until('3개', async () => (await row()).n === 3);
        await ui.click('.aiTab[data-ai=left]');
        await until('2개', async () => (await row()).n === 2);
        await shot('4-두개');
        await ui.click('.aiTab[data-ai=bottom]');
        await ui.click('.aiTab[data-ai=left]');
        await until('4개', async () => (await row()).n === 4);
        assert.match(await badge('left'), /응답 완료/);
      });

      await step('이어서 질문해도 상태가 정확하다', async () => {
        await ui.fill('#followText', '이어지는 질문');
        await ui.press('#followText', 'Control+Enter');
        await isBadge('top', '보내는 중').catch(() => {});
        await Promise.all(['top', 'bottom', 'left'].map((id) => isBadge(id, '응답 완료')));
        assert.equal((await inAi('chatgpt.com', 'window.__sent')).length, 2);
      });
    }

    if (part === 'failure') {
      await ui.evaluate(() => window.launcher.acceptAutoSend());
      await step('느린 AI와 전송 실패한 AI가 있어도 다른 AI는 완료된다', async () => {
        mock.scenarios['grok.com'] = 'slow';
        mock.scenarios['gemini.google.com'] = 'no-button';
        await ask('부분 실패 질문', ['top', 'bottom', 'left']);
        await isBadge('top', '응답 완료');
        assert.doesNotMatch(await badge('bottom'), /완료/);
        await isBadge('left', '입력됨');
        await shot('5-부분실패');
        await isBadge('bottom', '응답 완료');
        assert.equal((await inAi('gemini.google.com', 'window.__sent')).length, 0);
      });

      await step('전송 버튼이 반응하지 않으면 확인 불가로 표시한다', async () => {
        mock.scenarios['grok.com'] = 'ignore';
        await ui.evaluate(() => window.launcher.home('bottom'));
        await until('다시 불러오기', async () => await inAi('grok.com', 'window.__sent.length') === 0);
        await ask('반응 없음 질문', ['bottom']);
        await isBadge('bottom', '확인 불가');
      });

      await step('로그인 후 다시 시도하면 보관된 질문이 전송된다', async () => {
        mock.scenarios['gemini.google.com'] = 'login';
        await ui.evaluate(() => window.launcher.home('left'));
        await until('로그인 화면', async () => await inAi('gemini.google.com', "!!document.querySelector('input[type=email]')"));
        await ask('로그인 뒤 질문', ['left']);
        await isBadge('left', '로그인 필요');
        await inAi('gemini.google.com', "document.querySelector('a').click()");
        await until('로그인됨', async () => await inAi('gemini.google.com', '!!window.__sent'));
        await ui.click('.panel[data-ai=left] >> text=다시 시도');
        await isBadge('left', '응답 완료');
        assert.match((await inAi('gemini.google.com', 'window.__sent'))[0], /로그인 뒤 질문/);
      });
    }

    if (part === 'chatgpt') {
      await ui.evaluate(() => window.launcher.acceptAutoSend());
      for (const [scenario, name] of [['new-ui', '개편된 화면'], ['retype', '첫 입력을 못 알아채는 화면'], ['enter-only', '전송 버튼이 없는 화면']]) {
        await step(`ChatGPT ${name}에서도 한 번만 전송되고 완료까지 표시된다`, async () => {
          mock.scenarios['chatgpt.com'] = scenario;
          await ui.evaluate(() => window.launcher.home('top'));
          await until('새 화면', async () => await inAi('chatgpt.com', "!document.querySelector('#prompt-textarea') && window.__sent.length === 0"));
          await ask(`질문 ${scenario}\n둘째 줄`, ['top']);
          await isBadge('top', '응답 완료');
          const sent = await inAi('chatgpt.com', 'window.__sent');
          assert.equal(sent.length, 1);
          assert.equal(sent[0].replace(/\s+/g, ' ').trim(), `질문 ${scenario} 둘째 줄`);
        });
      }
      await step('진단 정보에는 질문 내용이 들어가지 않는다', async () => {
        await ui.evaluate(() => window.launcher.diagnose('top'));
        const text = await app.evaluate(({ clipboard }) => clipboard.readText());
        assert.match(text, /"site": "chatgpt"/);
        assert.doesNotMatch(text, /둘째 줄|모의 답변/);
      });
    }

    if (part === 'login') {
      for (const h of Object.values(HOSTS)) mock.scenarios[h] = 'login';
      const guide = () => ui.locator('.step[aria-current=step]').getAttribute('data-step');
      const press = (host) => inAi(host, "document.querySelector('a').click()");
      const loginPage = (host) => until(`${host} 로그인 화면`, () => inAi(host, "!!document.querySelector('a[href=\"/do-login\"]')"));

      await step('구글에 로그인하면 다음 AI로 차례로 넘어간다', async () => {
        await widget.click('#settingsBtn');
        await ui.click('#startLogin');
        await until('구글 단계', async () => await guide() === 'google');
        await loginPage('accounts.google.com');
        await shot('8-로그인');
        await press('accounts.google.com');
        await until('ChatGPT 단계', async () => await guide() === 'top');
        await loginPage('chatgpt.com');
        await press('chatgpt.com');
        await until('Claude 단계', async () => await guide() === 'right');
      });

      await step('건너뛸 수 있고, 끝나면 남은 곳을 알려준다', async () => {
        await ui.click('#tools >> text=건너뛰기');
        await until('Grok 단계', async () => await guide() === 'bottom');
        await loginPage('grok.com');
        await press('grok.com');
        await until('마침', async () => (await ui.locator('#loginView').innerText()).includes('확인되지 않은 곳: Claude'));
        await shot('9-로그인마침');
      });

      await step('Gemini는 구글 로그인으로 함께 로그인된다', async () => {
        await openAi('left');
        await until('Gemini 로그인됨', () => inAi('gemini.google.com', '!!window.__sent'));
      });

      await step('한 AI만 로그아웃하면 나머지는 유지되고, 모두 로그아웃하면 다 지워진다', async () => {
        const names = () => app.evaluate(async ({ session }) => (await session.fromPartition('persist:ai').cookies.get({})).map((c) => c.name).sort());
        await ui.evaluate(() => window.launcher.logout('top'));
        assert.deepEqual(await names(), ['SID', 'sso']);
        await ui.evaluate(() => window.launcher.logoutAll());
        assert.deepEqual(await names(), []);
      });
    }

    if (part === 'settings') {
      mock.scenarios['gemini.google.com'] = 'login';
      await step('설정과 바로가기를 바꾼다', async () => {
        await widget.click('#settingsBtn');
        await until('설정 창', () => shown('index'));
        await ui.click('#shortcutList >> text=+ 추가');
        await ui.fill('#shortcutName', '다음');
        await ui.fill('#shortcutUrl', 'javascript:alert(1)');
        await ui.click('#shortcutForm .primary');
        await until('주소 오류', async () => (await ui.locator('#shortcutDialog .error').innerText()).includes('확인'));
        await ui.fill('#shortcutUrl', 'daum.net');
        await ui.click('#shortcutForm .primary');
        await ui.waitForSelector('#shortcutList >> text=다음');
        await ui.fill('.aiRow[data-id=bottom] [name=name]', '내 AI');
        await ui.click('#shortcutList >> text=유튜브');
        await ui.click('#deleteShortcut');
        await ui.click('#confirmYes');
        await until('삭제', async () => await ui.locator('#shortcutList >> text=유튜브').count() === 0);
        // 바로가기를 바꿔도 저장 전인 입력은 남아 있어야 한다.
        assert.equal(await ui.inputValue('.aiRow[data-id=bottom] [name=name]'), '내 AI');
        assert.equal(await ui.locator('.aiRow[data-id=right] [name=sendMode]').isDisabled(), true);
        await shot('6-설정');
        await ui.fill('.aiRow[data-id=bottom] [name=url]', 'my-ai.example.com');
        await ui.click('#settingsForm footer .primary');
        await until('위젯에 반영', async () => (await names())[2] === '내 AI');
        assert.equal(await widget.locator('.seg[data-ai=bottom] text').textContent(), '내');
      });

      await step('위젯을 끌어 옮기면 위치를 기억하고, 클릭으로 처리하지 않는다', async () => {
        const before = await bounds();
        // 실제 마우스 위치 대신 화면 커서 값을 바꿔 끌기를 흉내 낸다.
        await app.evaluate(({ screen }) => { globalThis.__cursor = { x: 0, y: 0 }; screen.getCursorScreenPoint = () => globalThis.__cursor; });
        const box = await widget.locator('#wheel').boundingBox();
        const x = box.x + box.width / 2, y = box.y + 14;
        await app.evaluate((_e, p) => { globalThis.__cursor = p; }, { x: before.x + 60, y: before.y + 20 });
        await widget.mouse.move(x, y);
        await widget.mouse.down();
        await widget.mouse.move(x + 12, y + 4);
        await app.evaluate((_e, p) => { globalThis.__cursor = p; }, { x: before.x - 140, y: before.y + 120 });
        await widget.mouse.move(x + 20, y + 8);
        await widget.mouse.up();
        await until('이동', async () => { const b = await bounds(); return b.x === before.x - 200 && b.y === before.y + 100 && b.width === before.width; });
        assert.equal(await ui.locator('body').getAttribute('data-screen'), 'settings');
      });

      await step('AI를 끄면 위젯에 빈칸으로 남고, 다시 켤 수 있다', async () => {
        await ui.uncheck('.aiRow[data-id=bottom] [name=enabled]');
        await ui.click('#settingsForm footer .primary');
        await until('빈칸', async () => (await names()).join() === 'ChatGPT,Claude,Gemini' && await widget.locator('.empty').count() === 1);
        assert.equal(await compose.locator('#targets button').count(), 3);
        assert.equal(await ui.locator('.aiTab').count(), 3);
        await shot('7-세개만');
        await ui.check('.aiRow[data-id=bottom] [name=enabled]');
        await ui.click('#settingsForm footer .primary');
        await until('다시 켜짐', async () => (await names()).length === 4);
      });

      await step('앱 안에서 로그인한다', async () => {
        await openAi('left');
        await until('로그인 화면', async () => await inAi('gemini.google.com', "!!document.querySelector('input[type=email]')"));
        await inAi('gemini.google.com', "document.querySelector('a').click()");
        await until('로그인됨', async () => await inAi('gemini.google.com', '!!window.__sent'));
      });

      await step('다시 실행해도 로그인과 설정이 유지된다', async () => {
        const place = await bounds();
        await app.close();
        await launch();
        assert.deepEqual(await names(), ['ChatGPT', 'Claude', '내 AI', 'Gemini']);
        assert.deepEqual(await widget.locator('#items button').evaluateAll((n) => n.map((b) => b.title)), ['네이버', '다음', '답변 비교', '설정']);
        assert.deepEqual(await bounds(), place);
        await openAi('left');
        await until('로그인 유지', async () => await inAi('gemini.google.com', '!!window.__sent'));
      });

      await step('로그아웃하면 해당 AI의 로그인만 지워진다', async () => {
        await ui.evaluate(() => window.launcher.logout('left'));
        await until('로그인 화면', async () => await inAi('gemini.google.com', "!!document.querySelector('input[type=email]')"));
      });
    }

    assert.deepEqual(errors, []);
    console.log('실행 테스트 통과: ' + part);
  } finally {
    await app?.close().catch(() => {});
    mock.close();
  }
}
(async () => {
  const picked = process.argv.slice(2);
  for (const part of picked.length ? picked : PARTS) await run(part);
})().catch((e) => { console.error('✘', e.message); process.exit(1); });
