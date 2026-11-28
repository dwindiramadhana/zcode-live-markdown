#!/bin/zsh
#
# launch.sh — start ZCode with the Markdown composer formatter.
#
# It does NOT modify ZCode.app. The app is started normally, only with an extra
# `--inspect=127.0.0.1:<port>` argument (a one-shot Node inspector on localhost);
# inject.cjs then asks that inspector to load main-hook.cjs and the inspector is
# closed again from inside ZCode. When ZCode is already running, the inspector is
# opened with Node's debugger signal (SIGUSR1) instead: same injector, same
# closure, no restart needed.
#
#   launch.sh              start ZCode — or, when it already runs, bring it to
#                          the front and make sure the formatter is loaded
#   launch.sh --reinject   only load the formatter into the running ZCode
#
# Loading the hook twice is harmless (it is idempotent). Whenever something is
# missing, ZCode is started / left running without the formatter.
#
# ZC_KEEP_INSPECTOR=1 leaves the inspector port open after loading (debugging only).
#
set -u
DIR="${0:A:h}"
APP="${ZCODE_APP:-/Applications/ZCode.app}"
BIN="$APP/Contents/MacOS/ZCode"
LOG="$DIR/launcher.log"
log() { print -r -- "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" >> "$LOG"; }
say() { print -r -- "$*"; } # progress for whoever runs this in a terminal

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  say "usage: launch.sh            start ZCode with the composer formatter"
  say "       launch.sh --reinject  load the formatter into the running ZCode"
  exit 0
fi

# A problem for the terminal; started from the launcher app (no terminal) it is
# an alert instead, so a failure is never silent. ZC_NO_ALERT=1 leaves that to
# the caller (the watcher shows one alert itself when it gives up).
warn() {
  say "$*"
  [[ -t 1 || "${ZC_NO_ALERT:-}" == "1" ]] || /usr/bin/osascript -e "display alert \"ZCode Markdown\" message \"$*\" as critical" >/dev/null 2>&1
}

# ZCode has no single-instance lock: a second instance would fight over the same
# data files, so a running ZCode is never started a second time.
# (ps first: pgrep is blind to other processes in some restricted contexts.)
zcode_main_pid() { /bin/ps -axo pid=,comm= 2>/dev/null | /usr/bin/awk '$2 == "ZCode" { print $1; exit }'; }

# Seconds a process has been running (0 when it does not exist).
pid_age() {
  local t d=0 h=0 m=0 s=0
  t="$(/bin/ps -p "$1" -o etime= 2>/dev/null | /usr/bin/tr -d '[:space:]')"
  [[ -n "$t" ]] || { print -r -- 0; return; }
  [[ "$t" == *-* ]] && { d="${t%%-*}"; t="${t#*-}"; }
  [[ "$t" == *:*:* ]] && { h="${t%%:*}"; t="${t#*:}"; }
  m="${t%%:*}"; s="${t#*:}"
  print -r -- $(( ((10#$d * 24 + 10#$h) * 60 + 10#$m) * 60 + 10#$s ))
}

# Before Node is up, SIGUSR1 would terminate the process instead of opening its
# inspector; a process that has been running for a few seconds always is past that.
wait_started() {
  local i
  for i in {1..120}; do
    (( $(pid_age "$1") >= 5 )) && return 0
    sleep 0.5
  done
  return 1
}

# Listening TCP ports of a process, one per line.
listen_ports() {
  /usr/sbin/lsof -nP -a -p "$1" -iTCP -sTCP:LISTEN 2>/dev/null |
    /usr/bin/awk 'NR > 1 { n = split($9, a, ":"); if (n) print a[n] }' | /usr/bin/sort -nu
}

# Open the inspector of a running ZCode (Node's debugger signal) and print its
# port: the one new localhost port that answers like an inspector.
open_inspector() {
  local pid="$1" before="" p i
  before="$(listen_ports "$pid")"
  kill -USR1 "$pid" 2>/dev/null || { log "could not signal ZCode (pid $pid)"; return 1; }
  for i in {1..60}; do
    for p in ${(f)"$(listen_ports "$pid")"}; do
      [[ -n "$p" ]] || continue
      [[ -n "$before" ]] && print -r -- "$before" | /usr/bin/grep -qx -- "$p" && continue
      /usr/bin/curl -fs --max-time 1 "http://127.0.0.1:$p/json/list" 2>/dev/null | /usr/bin/grep -q webSocketDebuggerUrl || continue
      print -r -- "$p"
      return 0
    done
    sleep 0.25
  done
  return 1
}

# Runtime for inject.cjs: the system Node (>= 22) when available, else ZCode's
# own binary run as plain Node.
NODE="$(command -v node 2>/dev/null)"
NODE_OK=""
[[ -n "$NODE" ]] && [[ "$("$NODE" -p 'typeof WebSocket === "function" && typeof process.getBuiltinModule === "function"' 2>/dev/null)" == "true" ]] && NODE_OK=1
run_injector() { # $1 = inspector port, $2 = how long to wait for it (ms)
  local keep=""
  [[ "${ZC_KEEP_INSPECTOR:-}" == "1" ]] && keep="--keep-inspector"
  if [[ -n "$NODE_OK" ]]; then
    ZC_INJECT_WAIT_MS="$2" "$NODE" "$DIR/inject.cjs" "$1" ${=keep} >> "$LOG" 2>&1
  else
    ZC_INJECT_WAIT_MS="$2" ELECTRON_RUN_AS_NODE=1 "$BIN" "$DIR/inject.cjs" "$1" ${=keep} >> "$LOG" 2>&1
  fi
}

# Load the formatter into a running ZCode; says what it does.
ensure_formatter() { # $1 = pid of ZCode's main process
  local pid="$1" port
  say "Opening ZCode's local inspector (pid $pid)…"
  wait_started "$pid" || { warn "ZCode (pid $pid) did not finish starting: nothing was changed."; return 1; }
  port="$(open_inspector "$pid")" || {
    log "inspector did not open — ZCode keeps running without the formatter"
    warn "The inspector did not open: ZCode keeps running, but without the formatter."
    return 2
  }
  log "inspector opened on 127.0.0.1:$port; injecting"
  say "Loading the formatter (inspector on 127.0.0.1:$port)…"
  run_injector "$port" 15000 || { warn "Could not load the formatter: $(/usr/bin/tail -n 1 "$DIR/injector.log" 2>/dev/null)"; return 1; }
  say "Formatter loaded into the running ZCode. The inspector closes by itself within a few seconds."
}

if [[ "${1:-}" == "--reinject" ]]; then
  # An optional pid (the watcher passes the process it saw): it must be ZCode's main process.
  PID="${2:-}"
  if [[ -n "$PID" ]]; then
    [[ "$(/bin/ps -p "$PID" -o comm= 2>/dev/null | /usr/bin/awk -F/ '{ print $NF }')" == "ZCode" ]] || { say "Process $PID is not ZCode: nothing was changed."; exit 1; }
  else
    PID="$(zcode_main_pid)"
  fi
  [[ -n "$PID" ]] || { say "ZCode is not running."; exit 1; }
  ensure_formatter "$PID"
  exit $?
fi

PID="$(zcode_main_pid)"
if [[ -n "$PID" ]]; then
  # However ZCode was started (Dock, Spotlight, at login): the formatter gets loaded now.
  log "ZCode is already running: activated it and made sure the formatter is loaded"
  open -a "$APP"
  ensure_formatter "$PID" || log "formatter could not be loaded into the running ZCode"
  exit 0
fi

if [[ ! -x "$BIN" ]]; then
  log "ZCode not found at $BIN"
  warn "ZCode was not found at $BIN."
  exit 1
fi

if [[ ! -f "$DIR/main-hook.cjs" || ! -f "$DIR/composer-format.js" || ! -f "$DIR/inject.cjs" ]]; then
  log "patch files are missing: starting ZCode without the formatter"
  warn "The patch files are missing: ZCode starts without the formatter."
  open -a "$APP"
  exit 0
fi

# A free localhost port for the one-shot inspector.
PORT=$(( 9300 + RANDOM % 600 ))
for i in {1..40}; do
  nc -z 127.0.0.1 "$PORT" 2>/dev/null || break
  PORT=$(( 9300 + RANDOM % 600 ))
done

say "Starting ZCode…"
open -a "$APP" --args --inspect="127.0.0.1:$PORT"
log "starting ZCode (inspector on 127.0.0.1:$PORT)"
if ! run_injector "$PORT" 30000; then
  # The --inspect argument did not open an inspector: fall back to the signal route.
  log "no inspector on 127.0.0.1:$PORT, falling back to SIGUSR1"
  PID=""
  for i in {1..40}; do
    PID="$(zcode_main_pid)"
    [[ -n "$PID" ]] && break
    sleep 0.5
  done
  [[ -n "$PID" ]] || { log "ZCode did not start"; warn "ZCode did not start."; exit 1; }
  ensure_formatter "$PID" || warn "ZCode is running, but the formatter could not be loaded (see $LOG)."
fi
exit 0
