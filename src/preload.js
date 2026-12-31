'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const calls = ['state', 'save', 'acceptAutoSend', 'openChrome', 'openInChrome', 'pickChrome', 'openShortcut',
  'openAi', 'reload', 'home', 'logout', 'broadcast', 'retry', 'mark', 'copyPrompt'];

contextBridge.exposeInMainWorld('launcher', {
  ...Object.fromEntries(calls.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  layout: (rects) => ipcRenderer.send('layout', rects),
  onStatus: (fn) => ipcRenderer.on('status', (_e, id, status) => fn(id, status)),
  onPage: (fn) => ipcRenderer.on('page', (_e, id, page) => fn(id, page)),
});
