'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('A callback is required.');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('jarvis', Object.freeze({
  getAIStatus: () => ipcRenderer.invoke('jarvis:ai-status'),
  clearConversation: () => ipcRenderer.invoke('jarvis:clear-conversation'),
  cancelReply: () => ipcRenderer.invoke('jarvis:cancel-reply'),
  getStatus: () => ipcRenderer.invoke('jarvis:get-status'),
  saveSettings: (settings) => ipcRenderer.invoke('jarvis:save-settings', settings),
  execute: (text, source) => ipcRenderer.invoke('jarvis:execute', text, source),
  confirm: (id) => ipcRenderer.invoke('jarvis:confirm', id),
  cancel: (id) => ipcRenderer.invoke('jarvis:cancel', id),
  startListening: () => ipcRenderer.invoke('jarvis:start-listening'),
  stopListening: () => ipcRenderer.invoke('jarvis:stop-listening'),
  onSpeech: (callback) => subscribe('jarvis:speech-event', callback),
  speak: (request) => ipcRenderer.invoke('jarvis:speak', request),
  stopSpeaking: () => ipcRenderer.invoke('jarvis:stop-speaking'),
  setPanel: (panel) => ipcRenderer.invoke('jarvis:set-panel', panel),
  showMenu: () => ipcRenderer.invoke('jarvis:show-menu'),
  beginDrag: () => ipcRenderer.invoke('jarvis:begin-drag'),
  endDrag: () => ipcRenderer.invoke('jarvis:end-drag'),
  onNavigate: (callback) => subscribe('jarvis:navigate', callback),
  hide: () => ipcRenderer.invoke('jarvis:hide'),
  quit: () => ipcRenderer.invoke('jarvis:quit'),
}));
