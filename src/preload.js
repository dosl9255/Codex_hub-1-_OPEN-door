'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const calls = ['state', 'save', 'acceptAutoSend', 'openChrome', 'openInChrome', 'pickChrome', 'openShortcut',
  'openAi', 'reload', 'home', 'logout', 'broadcast', 'retry', 'mark', 'copyPrompt', 'showCompare', 'toggleCompose', 'closeCompose', 'menu', 'openSettings', 'toggleBar', 'setPanels', 'setLayout', 'diagnose', 'startLogin', 'goLogin', 'skipLogin', 'logoutAll'];

contextBridge.exposeInMainWorld('launcher', {
  ...Object.fromEntries(calls.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  layout: (rects) => ipcRenderer.send('layout', rects),
  drag: (phase) => ipcRenderer.send('drag', phase),
  widgetSize: (w, h) => ipcRenderer.send('widgetSize', w, h),
  passThrough: (on) => ipcRenderer.send('passThrough', on),
  onState: (fn) => ipcRenderer.on('state', (_e, state) => fn(state)),
  onStatus: (fn) => ipcRenderer.on('status', (_e, id, status) => fn(id, status)),
  onPage: (fn) => ipcRenderer.on('page', (_e, id, page) => fn(id, page)),
});
