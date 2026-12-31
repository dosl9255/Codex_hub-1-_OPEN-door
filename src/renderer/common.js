'use strict';
// 모든 창이 함께 쓰는 코드
const api = window.launcher;
const $ = (id) => document.getElementById(id);

const ICONS = {
  'chatgpt.com': 'openai', 'openai.com': 'openai', 'claude.ai': 'claude', 'grok.com': 'grok', 'x.ai': 'grok',
  'gemini.google.com': 'gemini', 'perplexity.ai': 'perplexity', 'deepseek.com': 'deepseek', 'copilot.microsoft.com': 'copilot',
  'mistral.ai': 'mistral', 'poe.com': 'poe', 'qwen.ai': 'qwen', 'kimi.com': 'kimi',
};

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'color') node.style.setProperty('--c', v);
    else if (k === 'data') Object.assign(node.dataset, v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}
const button = (text, onclick, className = 'quiet') => el('button', { type: 'button', textContent: text, onclick, className });

function svgEl(tag, attrs, ...children) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...children);
  return n;
}
function iconPath(ai) {
  let host = '';
  try { host = new URL(ai.url).hostname; } catch { /* 글자로 대신한다 */ }
  const key = Object.keys(ICONS).find((h) => host === h || host.endsWith('.' + h));
  return key ? ICON_PATHS[ICONS[key]] : null;
}
const firstLetter = (name) => [...name][0].toUpperCase();
// 아는 AI는 로고, 모르는 AI는 이름 첫 글자
function aiIcon(ai) {
  const d = iconPath(ai);
  return d ? svgEl('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svgEl('path', { d, 'fill-rule': 'evenodd' }))
    : el('span', { className: 'icon letter', textContent: firstLetter(ai.name), 'aria-hidden': 'true' });
}
const consentText = (names) => `${names} 페이지에 앱이 질문을 입력하고 전송 버튼을 누릅니다. 서비스 약관에 따라 자동 전송이 제한될 수 있고, 계정 이용에 영향을 줄 수 있습니다.`;
