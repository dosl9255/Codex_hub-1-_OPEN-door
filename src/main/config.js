'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SEND_MODES = ['batch', 'fill', 'copy'];
const OPEN_IN = ['app', 'chrome'];
const LAYOUTS = ['columns', 'grid'];
const WIDGET_SIZES = ['small', 'medium', 'large'];
const SLOTS = ['top', 'right', 'bottom', 'left'];

const ai = (id, name, url, color, sendMode) => ({ id, name, url, color, openIn: 'app', sendMode, inBroadcast: true, enabled: true });

const DEFAULTS = Object.freeze({
  version: 1,
  ais: [
    ai('top', 'ChatGPT', 'https://chatgpt.com/', '#0f8f6f', 'batch'),
    ai('right', 'Claude', 'https://claude.ai/new', '#cf6038', 'copy'),
    ai('bottom', 'Grok', 'https://grok.com/', '#1d1d1f', 'batch'),
    ai('left', 'Gemini', 'https://gemini.google.com/app', '#2f6fe4', 'batch'),
  ],
  shortcuts: [
    { id: 'naver', name: '네이버', url: 'https://www.naver.com/' },
    { id: 'youtube', name: '유튜브', url: 'https://www.youtube.com/' },
  ],
  chromePath: '',
  autoSendAccepted: false,
  view: { layout: 'columns' },
  widget: { size: 'medium', onTop: true, barOpen: true, position: null },
});

const defaults = () => structuredClone(DEFAULTS);

function normalizeUrl(input) {
  let text = String(input ?? '').trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    // javascript:, data: 등은 막고 "localhost:3000" 같은 주소는 허용한다.
    if (/^[a-z][a-z0-9+.-]*:(?!\d+(\/|$))/i.test(text)) return null;
    text = 'https://' + text;
  }
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return null;
    if (url.username || url.password) return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.href;
  } catch { return null; }
}

const cleanName = (value) => String(value ?? '').trim().slice(0, 30);

// 입력을 검사해 { config, errors }를 돌려준다. 잘못된 값은 이전 값(base)으로 둔다.
function validate(input, base = defaults()) {
  const errors = [];
  const config = structuredClone(base);
  const src = input && typeof input === 'object' ? input : {};

  if (Array.isArray(src.ais)) {
    config.ais = SLOTS.map((slot) => {
      const old = base.ais.find((a) => a.id === slot);
      const next = src.ais.find((a) => a && a.id === slot);
      if (!next) return old;
      const name = cleanName(next.name);
      const url = normalizeUrl(next.url);
      if (!name) errors.push(`${old.name}: 이름을 입력하세요.`);
      if (!url) errors.push(`${name || old.name}: 주소가 올바르지 않습니다. 예: https://example.com`);
      return {
        id: slot,
        name: name || old.name,
        url: url || old.url,
        color: /^#[0-9a-f]{6}$/i.test(next.color) ? next.color : old.color,
        openIn: OPEN_IN.includes(next.openIn) ? next.openIn : old.openIn,
        sendMode: SEND_MODES.includes(next.sendMode) ? next.sendMode : old.sendMode,
        enabled: typeof next.enabled === 'boolean' ? next.enabled : old.enabled,
        inBroadcast: typeof next.inBroadcast === 'boolean' ? next.inBroadcast : old.inBroadcast,
      };
    });
  }
  if (Array.isArray(src.shortcuts)) {
    const seen = new Set();
    config.shortcuts = [];
    for (const item of src.shortcuts.slice(0, 50)) {
      const name = cleanName(item?.name);
      const url = normalizeUrl(item?.url);
      const id = String(item?.id ?? '');
      if (!name || !url) { errors.push(`바로가기 ${name || '(이름 없음)'}: 이름과 주소를 확인하세요.`); continue; }
      if (!/^[\w-]{1,64}$/.test(id) || seen.has(id)) { errors.push(`바로가기 ${name}: 저장할 수 없는 항목입니다.`); continue; }
      seen.add(id);
      config.shortcuts.push({ id, name, url });
    }
  }
  if (typeof src.chromePath === 'string') config.chromePath = src.chromePath;
  if (typeof src.autoSendAccepted === 'boolean') config.autoSendAccepted = src.autoSendAccepted;
  if (LAYOUTS.includes(src.view?.layout)) config.view.layout = src.view.layout;
  if (src.widget && typeof src.widget === 'object') {
    const { size, onTop, barOpen, position } = src.widget;
    if (WIDGET_SIZES.includes(size)) config.widget.size = size;
    if (typeof onTop === 'boolean') config.widget.onTop = onTop;
    if (typeof barOpen === 'boolean') config.widget.barOpen = barOpen;
    if (position && [position.x, position.y].every(Number.isInteger)) config.widget.position = { x: position.x, y: position.y };
  }
  return { config, errors };
}

class ConfigStore {
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.notice = '';
    this.value = this.#load();
  }

  // 시작 알림은 한 번만 보여준다.
  takeNotice() {
    const text = this.notice;
    this.notice = '';
    return text;
  }

  #load() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) {
      if (e.code !== 'ENOENT') this.notice = '설정 파일을 읽지 못해 기본 설정으로 시작했습니다.';
      return defaults();
    }
    try {
      return validate(JSON.parse(text)).config;
    } catch {
      const backup = this.file.replace(/\.json$/, `.broken-${Date.now()}.json`);
      try { fs.copyFileSync(this.file, backup); } catch { /* 백업 실패는 시작을 막지 않는다 */ }
      this.notice = '설정 파일이 손상되어 기본 설정으로 시작했습니다. 이전 파일은 따로 보관했습니다.';
      return defaults();
    }
  }

  // 하나라도 잘못되면 아무것도 저장하지 않는다.
  save(patch) {
    const { config, errors } = validate(patch, this.value);
    if (errors.length) return { ok: false, errors };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      return { ok: false, errors: [`설정을 저장하지 못했습니다: ${e.message}`] };
    }
    this.value = config;
    return { ok: true, errors: [] };
  }
}

module.exports = { ConfigStore, validate, normalizeUrl, defaults };
