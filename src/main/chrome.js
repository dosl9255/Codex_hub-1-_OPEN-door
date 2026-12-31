'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

function candidates(platform, env) {
  if (platform === 'win32') {
    return [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]
      .filter(Boolean)
      .map((base) => path.win32.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  if (platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
}

function parseRegistry(output) {
  const match = /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(output || '');
  return match ? match[1].replace(/^"|"$/g, '') : null;
}

function queryRegistry(root) {
  const key = `${root}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe`;
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/ve'], { windowsHide: true, timeout: 3000 }, (err, out) => resolve(err ? null : parseRegistry(out)));
  });
}

async function findChrome(custom, { platform = process.platform, env = process.env, exists = fs.existsSync, registry = queryRegistry } = {}) {
  if (custom && exists(custom)) return custom;
  const found = candidates(platform, env).find((p) => exists(p));
  if (found) return found;
  if (platform === 'win32') {
    for (const root of ['HKCU', 'HKLM']) {
      const p = await registry(root);
      if (p && exists(p)) return p;
    }
  }
  return null;
}

function launch(file, url) {
  return new Promise((resolve) => {
    const child = spawn(file, url ? [url] : [], { detached: true, stdio: 'ignore' });
    child.once('error', (e) => resolve({ ok: false, error: `Chrome을 실행하지 못했습니다: ${e.message}` }));
    child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
  });
}

module.exports = { findChrome, launch, parseRegistry };
