/*
 * main-hook.cjs — runs in ZCode's main process and injects composer-format.js
 * into the chat renderer (out/renderer/index.html).
 *
 * It is loaded at start-up by inject.cjs (through the --inspect port that the
 * launcher passes to ZCode), or on demand for testing. It does nothing unless
 * it runs inside the Electron main process, so loading it anywhere else is a
 * no-op. Nothing in the app bundle is modified.
 */
'use strict';
(() => {
  const g = globalThis;
  if (g.__zcFmtHook && g.__zcFmtHook.loaded) return g.__zcFmtHook.info(); // idempotent
  let electron;
  try {
    electron = require('electron');
  } catch (_) {
    return undefined; // not an Electron process
  }
  const app = electron && electron.app;
  const webContents = electron && electron.webContents;
  if (process.type !== 'browser' || !app || !webContents || typeof webContents.getAllWebContents !== 'function') return undefined;

  const fs = require('node:fs');
  const path = require('node:path');
  // Optional user overrides: { "enterContinues": false, "bold": false, ... }
  let cfg = null;
  try {
    cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  } catch (_) {}
  const SOURCE =
    (cfg && typeof cfg === 'object' ? `window.zcFmtConfig = ${JSON.stringify(cfg)};\n` : '') +
    fs.readFileSync(path.join(__dirname, 'composer-format.js'), 'utf8');
  const MATCH = '/out/renderer/index.html'; // the chat shell (not webviews / sandbox pages)

  const log = (...args) => {
    try {
      console.info('[zc-fmt]', ...args);
    } catch (_) {}
  };
  const state = { loaded: true, pid: process.pid, injected: {} };

  const isChat = (wc) => {
    try {
      return wc.getURL().includes(MATCH);
    } catch (_) {
      return false;
    }
  };
  const inject = (wc) => {
    if (wc.isDestroyed() || !isChat(wc)) return;
    wc.executeJavaScript(SOURCE, false).then(
      () => {
        state.injected[wc.id] = (state.injected[wc.id] || 0) + 1;
        log(`composer formatting injected (webContents ${wc.id})`);
      },
      (err) => log('injection failed:', err && err.message),
    );
  };
  const listeners = new Map(); // webContents id -> { wc, onLoad }
  const attach = (wc) => {
    const onLoad = () => inject(wc);
    listeners.set(wc.id, { wc, onLoad });
    wc.on('did-finish-load', onLoad); // every full load / reload of the page
    if (!wc.isLoading()) inject(wc); // already loaded: hook was attached late
  };
  const onCreated = (_event, wc) => attach(wc);
  app.on('web-contents-created', onCreated);
  webContents.getAllWebContents().forEach(attach);

  state.info = () => ({ loaded: true, pid: process.pid, injected: Object.assign({}, state.injected) });
  state.dispose = () => {
    app.removeListener('web-contents-created', onCreated);
    for (const { wc, onLoad } of listeners.values()) {
      try {
        wc.removeListener('did-finish-load', onLoad);
      } catch (_) {}
    }
    listeners.clear();
    state.loaded = false;
  };
  g.__zcFmtHook = state;
  log('hook installed in main process');
  return state.info();
})();
