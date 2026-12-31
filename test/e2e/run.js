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
const PARTS = ['flow', 'failure', 'settings'];

async function run(part) {
  fs.mkdirSync(out, { recursive: true });
  const mock = await startMock();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-e2e-'));
  let app, ui;
  const errors = [];

  async function launch() {
    const args = [root, '--ignore-certificate-errors', '--no-proxy-server', `--host-resolver-rules=MAP * 127.0.0.1:${mock.port}`];
    if (process.platform === 'linux') args.push('--no-sandbox');
    app = await _electron.launch({ args, executablePath: require('electron'), env: { ...process.env, AI_LAUNCHER_DATA: data } });
    ui = await app.firstWindow();
    ui.on('pageerror', (e) => errors.push(e.message));
    ui.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await ui.waitForSelector('#ring .ai');
  }
  // AI 화면 안에서 코드를 실행한다(테스트 확인용).
  const inAi = (host, code) => app.evaluate(({ webContents }, a) => {
    const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().includes('//' + a.host));
    return wc ? wc.executeJavaScript(a.code) : null;
  }, { host, code });
  const badge = (id) => ui.locator(`.panel[data-ai=${id}] .badge`).innerText();
  const isBadge = (id, text) => until(`${id} → ${text}`, async () => (await badge(id)).includes(text));
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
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
    if (await ui.locator('body').getAttribute('data-screen') !== 'launcher') await ui.click('#back');
    await ui.click('#openCompose');
    for (const id of Object.keys(HOSTS)) await ui.locator(`#targets input[value=${id}]`).setChecked(ids.includes(id));
    await ui.fill('#prompt', text);
    await ui.click('#sendAll');
  };
  const step = async (name, fn) => {
    try { await fn(); console.log(`✔ ${name}`); } catch (e) { await shot(`실패-${part}`).catch(() => {}); e.message = `${name}: ${e.message}`; throw e; }
  };

  try {
    await launch();
    if (part === 'flow') {
      await step('시작하면 원형 런처가 먼저 보인다', async () => {
        assert.equal(await ui.locator('body').getAttribute('data-screen'), 'launcher');
        assert.deepEqual(await ui.locator('#ring .ai').allInnerTexts(), ['ChatGPT', 'Claude', 'Grok', 'Gemini']);
        assert.deepEqual(await views(), []);
        await shot('1-런처');
      });

      await step('개별 AI를 앱 안에서 연다', async () => {
        await ui.click('.ai.pos-top');
        await until('ChatGPT 화면', async () => (await views()).some((v) => v.url.includes('chatgpt.com') && v.width > 600));
        await ui.click('#back');
        await until('화면 숨김', async () => (await views()).length === 0);
      });

      const question = '첫 줄 질문입니다\n둘째 줄 "따옴표" <b>태그</b> \\ ${x}';
      await step('첫 일괄 전송은 동의를 받는다', async () => {
        await ask(question, ['top', 'right', 'bottom', 'left']);
        await ui.waitForSelector('#confirmDialog[open]');
        await wait(300);
        assert.deepEqual(await inAi('chatgpt.com', 'window.__sent'), []);
        await shot('2-공용질문');
        await ui.click('#confirmYes');
        await ui.waitForSelector('#compare .panel');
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
        await shot('3-비교');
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
        await shot('4-부분실패');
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

    if (part === 'settings') {
      mock.scenarios['gemini.google.com'] = 'login';
      await step('설정과 바로가기를 바꾼다', async () => {
        await ui.click('#addShortcut');
        await ui.fill('#shortcutName', '다음');
        await ui.fill('#shortcutUrl', 'javascript:alert(1)');
        await ui.click('#shortcutForm .primary');
        await until('주소 오류', async () => (await ui.locator('#shortcutDialog .error').innerText()).includes('확인'));
        await ui.fill('#shortcutUrl', 'daum.net');
        await ui.click('#shortcutForm .primary');
        await ui.waitForSelector('#shortcutList >> text=다음');
        await ui.click('#editShortcuts');
        await ui.click('#shortcutList >> text=유튜브');
        await ui.click('#deleteShortcut');
        await ui.click('#confirmYes');
        await until('삭제', async () => await ui.locator('#shortcutList >> text=유튜브').count() === 0);
        await ui.click('#editShortcuts');
        await ui.click('#openSettings');
        await shot('5-설정');
        assert.equal(await ui.locator('.aiRow[data-id=right] [name=sendMode]').isDisabled(), true);
        await ui.fill('.aiRow[data-id=bottom] [name=name]', '내 AI');
        await ui.fill('.aiRow[data-id=bottom] [name=url]', 'my-ai.example.com');
        await ui.click('#settingsForm footer .primary');
        await ui.waitForSelector('.ai.pos-bottom >> text=내 AI');
      });

      await step('앱 안에서 로그인한다', async () => {
        await ui.click('.ai.pos-left');
        await until('로그인 화면', async () => await inAi('gemini.google.com', "!!document.querySelector('input[type=email]')"));
        await inAi('gemini.google.com', "document.querySelector('a').click()");
        await until('로그인됨', async () => await inAi('gemini.google.com', '!!window.__sent'));
      });

      await step('다시 실행해도 로그인과 설정이 유지된다', async () => {
        await app.close();
        await launch();
        assert.deepEqual(await ui.locator('#ring .ai').allInnerTexts(), ['ChatGPT', 'Claude', '내 AI', 'Gemini']);
        assert.deepEqual(await ui.locator('#shortcutList button').allInnerTexts(), ['네이버', '다음']);
        await ui.click('.ai.pos-left');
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
