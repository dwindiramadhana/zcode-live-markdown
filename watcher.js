#!/usr/bin/env osascript -l JavaScript
/*
 * watcher.js — macOS: load the ZCode composer formatter whenever ZCode starts,
 * so ZCode can simply be opened the usual way (Dock, Spotlight, at login).
 *
 * It runs as a LaunchAgent (install-autostart.sh). Twice a second it asks AppKit
 * whether an app with ZCode's bundle id is running — an in-process lookup that
 * costs a few microseconds and starts no processes. For every new ZCode process
 * it runs "launch.sh --reinject": that script waits until ZCode can take its
 * signal, opens the local inspector, loads the formatter, and the inspector
 * closes by itself. Nothing in ZCode.app is touched.
 *
 * Environment (for testing):
 *   ZCODE_APP=<path>     another app to watch, e.g. /System/Applications/TextEdit.app
 *   ZC_WATCH_DRY=1       only log what would happen
 *   ZC_WATCH_SECONDS=n   exit after n seconds instead of running forever
 */
ObjC.import('AppKit');
ObjC.import('Foundation');

(function () {
  'use strict';
  // ObjC hands out wrapper objects: unwrap every value before comparing it.
  const envObj = $.NSProcessInfo.processInfo.environment;
  const env = (k) => ObjC.unwrap(envObj.objectForKey(k)) || '';
  const argv = ObjC.unwrap($.NSProcessInfo.processInfo.arguments) || [];
  const scriptPath = ObjC.unwrap(argv[argv.length - 1]) || '';
  const DIR = ObjC.unwrap($(scriptPath).stringByDeletingLastPathComponent);
  const APP = env('ZCODE_APP') || '/Applications/ZCode.app';
  const INTERVAL = 0.5; // seconds between lookups
  const MAX_TRIES = 3; // attempts per ZCode process
  const RETRY_AFTER = 5; // seconds before the next attempt
  const DRY = env('ZC_WATCH_DRY') === '1';
  const RUN_FOR = Number(env('ZC_WATCH_SECONDS')) || 0;

  const bundle = $.NSBundle.bundleWithURL($.NSURL.fileURLWithPath(APP));
  const BID = ObjC.unwrap(bundle.bundleIdentifier) || 'dev.zcode.app';

  const now = () => new Date().getTime() / 1000;
  const log = (msg) => console.log(new Date().toISOString() + ' ' + msg);
  const running = () => {
    const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(BID);
    return ObjC.unwrap(apps) || [];
  };

  // "launch.sh --reinject <pid>", waited for; its exit status (0 = formatter loaded).
  // The pid is passed on purpose: the script signals exactly the process seen here.
  function reinject(pid) {
    const task = $.NSTask.alloc.init;
    task.executableURL = $.NSURL.fileURLWithPath('/bin/zsh');
    task.arguments = $([DIR + '/launch.sh', '--reinject', String(pid)]);
    task.environment = $({ ZC_NO_ALERT: '1' });
    task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
    task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
    task.launch;
    task.waitUntilExit;
    return Number(task.terminationStatus);
  }

  function tellUser(text) {
    try {
      const alert = $.NSAlert.alloc.init;
      alert.messageText = 'ZCode Markdown';
      alert.informativeText = text;
      alert.alertStyle = $.NSAlertStyleWarning;
      alert.runModal;
    } catch (e) {
      log('could not show the alert: ' + e);
    }
  }

  const handled = {}; // pid → done (loaded, or given up)
  const tries = {}; // pid → attempts so far
  const retryAt = {}; // pid → earliest next attempt

  function tick() {
    const apps = running();
    if (!apps.length) {
      // ZCode is not running: its next start gets the formatter again.
      for (const k of Object.keys(handled)) { delete handled[k]; delete tries[k]; delete retryAt[k]; }
      return;
    }
    for (const app of apps) {
      const pid = Number(app.processIdentifier);
      if (handled[pid] || now() < (retryAt[pid] || 0)) continue;
      const n = tries[pid] = (tries[pid] || 0) + 1;
      log('ZCode is running (pid ' + pid + '): ' + (DRY ? 'would load the formatter' : 'loading the formatter') + (n > 1 ? ', try ' + n : ''));
      const ok = DRY ? true : reinject(pid) === 0;
      if (ok) {
        handled[pid] = true;
        log(DRY ? 'dry run, nothing executed' : 'formatter loaded (pid ' + pid + ')');
      } else if (n >= MAX_TRIES) {
        handled[pid] = true;
        log('gave up after ' + n + ' tries (pid ' + pid + ')');
        if (!DRY) tellUser('The Markdown formatter could not be loaded into ZCode (see watcher.log and launcher.log).');
      } else {
        retryAt[pid] = now() + RETRY_AFTER;
        log('failed, trying again in ' + RETRY_AFTER + ' s');
      }
    }
  }

  log('watching ' + BID + ' at ' + APP + (DRY ? ' (dry run)' : ''));
  const end = RUN_FOR ? now() + RUN_FOR : 0;
  for (;;) {
    try {
      tick();
    } catch (e) {
      log('error: ' + e);
    }
    if (end && now() >= end) break;
    delay(INTERVAL);
  }
})();
