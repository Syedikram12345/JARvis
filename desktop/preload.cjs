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
  localSetupStatus: () => ipcRenderer.invoke('jarvis:local-setup-status'),
  startVoiceCheck: (target, id) => ipcRenderer.invoke('jarvis:voice-check-start', target, id),
  cancelVoiceCheck: () => ipcRenderer.invoke('jarvis:voice-check-cancel'),
  saveVoiceCorrection: id => ipcRenderer.invoke('jarvis:voice-check-save', id),
  removeVoiceCorrection: phrase => ipcRenderer.invoke('jarvis:voice-check-remove', phrase),
  markVoiceCheckDone: () => ipcRenderer.invoke('jarvis:voice-check-done'),
  onVoiceCheckProgress: callback => subscribe('jarvis:voice-check-progress', callback),
  onlineStatus: () => ipcRenderer.invoke('jarvis:online-status'),
  onlineSessionStatus: () => ipcRenderer.invoke('jarvis:online-session-status'),
  beginOnlineSession: () => ipcRenderer.invoke('jarvis:begin-online-session'),
  webLookupStatus: () => ipcRenderer.invoke('jarvis:web-lookup-status'),
  saveWebLookupKey: key => ipcRenderer.invoke('jarvis:save-web-lookup-key', key),
  removeWebLookupKey: () => ipcRenderer.invoke('jarvis:remove-web-lookup-key'),
  saveOnlineKey: key => ipcRenderer.invoke('jarvis:save-online-key', key),
  removeOnlineKey: () => ipcRenderer.invoke('jarvis:remove-online-key'),
  transcribeOnline: packet => ipcRenderer.invoke('jarvis:transcribe-online', packet),
  cancelOnline: () => ipcRenderer.invoke('jarvis:cancel-online'),
  startLocalSetup: () => ipcRenderer.invoke('jarvis:start-local-setup'),
  cancelLocalSetup: () => ipcRenderer.invoke('jarvis:cancel-local-setup'),
  clearConversation: () => ipcRenderer.invoke('jarvis:clear-conversation'),
  cancelReply: () => ipcRenderer.invoke('jarvis:cancel-reply'),
  getStatus: refreshSpeech => ipcRenderer.invoke('jarvis:get-status', refreshSpeech),
  saveSettings: (settings) => ipcRenderer.invoke('jarvis:save-settings', settings),
  execute: (text, source, requestId) => ipcRenderer.invoke('jarvis:execute', text, source, requestId),
  onReplyChunk: callback => subscribe('jarvis:reply-chunk', callback),
  confirm: (id) => ipcRenderer.invoke('jarvis:confirm', id),
  cancel: (id) => ipcRenderer.invoke('jarvis:cancel', id),
  startListening: mode => ipcRenderer.invoke('jarvis:start-listening', mode),
  stopListening: () => ipcRenderer.invoke('jarvis:stop-listening'),
  onSpeech: (callback) => subscribe('jarvis:speech-event', callback),
  speak: (request) => ipcRenderer.invoke('jarvis:speak', request),
  stopSpeaking: () => ipcRenderer.invoke('jarvis:stop-speaking'),
  startInterruptListener: () => ipcRenderer.invoke('jarvis:start-interrupt-listener'),
  stopInterruptListener: () => ipcRenderer.invoke('jarvis:stop-interrupt-listener'),
  addSearchFolder: () => ipcRenderer.invoke('jarvis:add-search-folder'),
  removeSearchFolder: folder => ipcRenderer.invoke('jarvis:remove-search-folder', folder),
  setPanel: (panel) => ipcRenderer.invoke('jarvis:set-panel', panel),
  showMenu: () => ipcRenderer.invoke('jarvis:show-menu'),
  beginDrag: () => ipcRenderer.invoke('jarvis:begin-drag'),
  endDrag: () => ipcRenderer.invoke('jarvis:end-drag'),
  onNavigate: (callback) => subscribe('jarvis:navigate', callback),
  hide: () => ipcRenderer.invoke('jarvis:hide'),
  quit: () => ipcRenderer.invoke('jarvis:quit'),
}));
