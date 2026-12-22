'use strict';

const { sanitizeAliases } = require('./voice-check.cjs');

const DEFAULT_SETTINGS = Object.freeze({
  color: '#9c92ff', voice: '', speechEngine: 'windows', neuralVoice: 'af_heart', rate: 0, volume: 80, alwaysOnTop: true,
  model: '', allowApps: true, allowWeb: true, allowClipboard: true,
  allowNotes: true, preferredName: 'Boss', onboardingComplete: false, micEnabled: true, launchAtLogin: false, bargeIn: true, manageLocalServices: false, speakTypedReplies: false, speechCulture: '', onlineSpeech: false, voiceAliases: Object.freeze([]), voiceCheckDone: false, webLookup: false, defaultAnswerRoute: 'offline', searchFolders: Object.freeze([]),
});
const path = require('node:path');
const { fileURLToPath } = require('node:url');

function isExpectedFileUrl(target, expectedPath, { platform = process.platform, convertFileUrl = fileURLToPath } = {}) {
  try {
    const url = new URL(target);
    if (url.protocol !== 'file:') return false;
    const actualPath = convertFileUrl(url);
    const pathApi = platform === 'win32' ? path.win32 : path;
    const actual = pathApi.resolve(actualPath);
    const expected = pathApi.resolve(expectedPath);
    return platform === 'win32' ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
  } catch {
    return false;
  }
}

function isTrustedAudioPermission({ permission, mainFrame, trustedSender, requestingUrl, mediaType, mediaTypes } = {}) {
  if (permission !== 'media' || !mainFrame || !trustedSender || !requestingUrl) return false;
  if (mediaType !== undefined && mediaType !== 'audio') return false;
  if (Array.isArray(mediaTypes)) {
    if (!mediaTypes.includes('audio') || mediaTypes.includes('video')) return false;
  } else if (mediaType !== 'audio') {
    return false;
  }
  return true;
}

function speechExecutablePath({ isPackaged, resourcesPath, desktopPath }) {
  const root = isPackaged ? resourcesPath : desktopPath;
  const pathApi = /^[A-Za-z]:[\\/]|^\\\\/.test(root) ? path.win32 : path;
  return isPackaged
    ? pathApi.join(root, 'app.asar.unpacked', 'desktop', 'generated', 'JarvisSpeech.exe')
    : pathApi.join(root, 'generated', 'JarvisSpeech.exe');
}

function validateSettings(partial, current = DEFAULT_SETTINGS) {
  if (!partial || typeof partial !== 'object' || Array.isArray(partial)) throw new Error('Settings must be an object.');
  const next = { ...current };
  for (const [key, value] of Object.entries(partial)) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    if (key === 'color') {
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Color must be a six-digit hex value.');
    } else if (key === 'speechEngine') {
      if (!['auto', 'windows', 'neural'].includes(value)) throw new Error('Speech engine is invalid.');
    } else if (key === 'neuralVoice') {
      if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/.test(value)) throw new Error('Neural voice is invalid.');
    } else if (key === 'voice') {
      if (typeof value !== 'string' || value.length > 256 || /[\r\n\0]/.test(value)) throw new Error('Voice name is invalid.');
    } else if (key === 'rate') {
      if (!Number.isInteger(value) || value < -10 || value > 10) throw new Error('Speech rate must be between -10 and 10.');
    } else if (key === 'volume') {
      if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error('Speech volume must be between 0 and 100.');
    } else if (key === 'model') {
      if (typeof value !== 'string' || value.length > 128 || (value && !/^[A-Za-z0-9._:/-]+$/.test(value))) throw new Error('Local model name is invalid.');
    } else if (key === 'preferredName') {
      if (typeof value !== 'string' || value.trim().length < 1 || value.trim().length > 40 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Name must be 1–40 characters without control characters.');
      next[key] = value.trim();
      continue;
    } else if (key === 'voiceAliases') {
      next[key] = sanitizeAliases(value);
      continue;
    } else if (key === 'defaultAnswerRoute') {
      if (!['offline', 'web'].includes(value)) throw new Error('Answer preference is invalid.');
    } else if (key === 'speechCulture') {
      if (typeof value !== 'string' || (value && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){1,2}$/i.test(value))) throw new Error('Speech language is invalid.');
    } else if (key === 'searchFolders') {
      if (!Array.isArray(value) || value.length > 8 || value.some(folder => typeof folder !== 'string' || !folder.trim() || folder.length > 520 || /[\r\n\0]/.test(folder))) {
        throw new Error('Search folders must be selected in Settings.');
      }
      next[key] = [...new Set(value)];
      continue;
    } else if (key === 'onboardingComplete') {
      if (typeof value !== 'boolean') throw new Error('onboardingComplete must be true or false.');
    } else if (typeof value !== 'boolean') {
      throw new Error(`${key} must be true or false.`);
    }
    next[key] = value;
  }
  return next;
}

function parseInstallerPreferredName(output) {
  if (typeof output !== 'string') return null;
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 2) return null;
  const value = lines[1].match(/^PreferredName\s+REG_SZ\s+(.*)$/i)?.[1]?.trim();
  if (!value) return null;
  try { return validateSettings({ preferredName: value }).preferredName; }
  catch { return null; }
}

function speechArgs(operation, extra = []) {
  if (!['listen', 'voices', 'speak'].includes(operation)) throw new Error('Unsupported speech operation.');
  if (!Array.isArray(extra) || extra.length > 1 || extra.some((arg) => typeof arg !== 'string' || !['--check', '--interrupt'].includes(arg))) {
    throw new Error('Invalid speech arguments.');
  }
  if (extra.length && operation !== 'listen') throw new Error('Invalid speech arguments.');
  return [`--${operation}`, ...extra];
}

function makeSpeechEvent(line) {
  if (typeof line !== 'string' || line.length > 16_384) return null;
  try {
    const value = JSON.parse(line);
    if (!value || !['ready', 'text', 'error', 'stopped'].includes(value.type)) return null;
    if (value.type === 'text' && (typeof value.text !== 'string' || value.text.length > 5_000)) return null;
    if (value.confidence !== undefined && (!Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1)) return null;
    if (value.mode !== undefined && !['command', 'dictation'].includes(value.mode)) return null;
    if (value.heard !== undefined && (typeof value.heard !== 'string' || value.heard.length > 5_000)) return null;
    if (['error', 'ready'].includes(value.type) && typeof value.message !== 'string') return null;
    return value;
  } catch {
    return null;
  }
}

function createSerialQueue() {
  let tail = Promise.resolve();
  return {
    run(task) {
      const result = tail.then(task);
      tail = result.catch(() => {});
      return result;
    },
  };
}

module.exports = {
  DEFAULT_SETTINGS,
  validateSettings,
  parseInstallerPreferredName,
  speechArgs,
  makeSpeechEvent,
  createSerialQueue,
  isExpectedFileUrl,
  isTrustedAudioPermission,
  speechExecutablePath,
};
