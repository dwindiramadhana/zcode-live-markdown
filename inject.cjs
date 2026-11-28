#!/usr/bin/env node
/*
 * inject.cjs — start-up injector for the ZCode composer formatter.
 *
 * The launcher starts ZCode with `--inspect=127.0.0.1:<port>` (a Node inspector
 * on the main process that only listens on localhost) and then runs this script,
 * which asks that inspector to load main-hook.cjs. Afterwards the inspector is
 * closed again from inside ZCode, so no debug port is left open.
 *
 * Usage: node inject.cjs <port> [--keep-inspector]
 *
 * Works with Node >= 22, or with ZCode's own binary as Node:
 *   ELECTRON_RUN_AS_NODE=1 /Applications/ZCode.app/Contents/MacOS/ZCode inject.cjs <port>
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOOK = path.join(__dirname, 'main-hook.cjs');
const LOG = path.join(__dirname, 'injector.log');
const PORT = Number(process.argv[2]) || 9329;
const KEEP_INSPECTOR = process.argv.includes('--keep-inspector');
const WAIT_MS = Number(process.env.ZC_INJECT_WAIT_MS) || 60000; // the app may still be starting

function log(line) {
  const text = `[${new Date().toISOString()}] ${line}`;
  try {
    fs.appendFileSync(LOG, `${text}\n`);
  } catch (_) {}
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function findTarget() {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const list = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      const target = Array.isArray(list) && list.find((t) => t.webSocketDebuggerUrl);
      if (target) return target;
    } catch (_) {} // not up yet
    await sleep(400);
  }
  return null;
}

function evaluate(target, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const fail = (err) => {
      try {
        ws.close();
      } catch (_) {}
      reject(err);
    };
    ws.onerror = () => fail(new Error('inspector websocket error'));
    ws.onopen = () => {
      const timer = setTimeout(() => fail(new Error('inspector evaluate timed out')), 15000);
      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (_) {
          return;
        }
        if (msg.id !== 1) return;
        clearTimeout(timer);
        try {
          ws.close();
        } catch (_) {}
        resolve(msg);
      };
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true },
      }));
    };
  });
}

(async () => {
  const target = await findTarget();
  if (!target) {
    log(`inspector not reachable on 127.0.0.1:${PORT} — ZCode runs without the composer formatter`);
    process.exit(2);
  }
  // Loaded through createRequire() because the main process is ESM (no global require).
  const closeLater = KEEP_INSPECTOR ? '' : `
    setTimeout(() => { try { process.getBuiltinModule('node:inspector').close(); } catch (e) {} }, 3000);`;
  const expression = `(() => {
    try {
      const req = process.getBuiltinModule('node:module').createRequire(${JSON.stringify(HOOK)});
      req(${JSON.stringify(HOOK)});${closeLater}
      return 'ok';
    } catch (e) { return 'error: ' + ((e && e.stack) || e); }
  })()`;
  const reply = await evaluate(target, expression);
  const value = reply && reply.result && reply.result.result && reply.result.result.value;
  const ok = value === 'ok';
  log(`${ok ? 'hook loaded into ZCode main process' : `failed: ${JSON.stringify(value || reply)}`} (port ${PORT}${KEEP_INSPECTOR ? ', inspector kept open' : ''})`);
  process.exit(ok ? 0 : 1);
})().catch((err) => {
  log(`injector error: ${(err && err.stack) || err}`);
  process.exit(1);
});
