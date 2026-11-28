#!/bin/zsh
#
# install-autostart.sh — load the formatter automatically whenever ZCode starts,
# so ZCode can be opened the usual way (Dock, Spotlight, at login).
#
# Registers a LaunchAgent: a background item for your user only (no administrator
# needed) that runs watcher.js. Safe to run again after updates.
# Undo: uninstall.sh
#
set -u
DIR="${0:A:h}"
LABEL="io.github.dwindiramadhana.zcode-live-markdown"
AGENTS="$HOME/Library/LaunchAgents"
PLIST="$AGENTS/$LABEL.plist"
DOMAIN="gui/$(id -u)"

for f in watcher.js launch.sh composer-format.js main-hook.cjs inject.cjs; do
  [[ -f "$DIR/$f" ]] || { print -r -- "missing: $DIR/$f"; exit 1; }
done
[[ -x "$DIR/launch.sh" ]] || chmod +x "$DIR/launch.sh"
XMLDIR="${DIR//&/&amp;}"

mkdir -p "$AGENTS"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/osascript</string>
    <string>-l</string>
    <string>JavaScript</string>
    <string>$XMLDIR/watcher.js</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$XMLDIR/watcher.log</string>
  <key>StandardErrorPath</key><string>$XMLDIR/watcher.log</string>
</dict>
</plist>
PLIST
/usr/bin/plutil -lint "$PLIST" >/dev/null || { print -r -- "the generated file is not valid: $PLIST"; exit 1; }

# (Re)load it: out first, in case an older copy is still registered.
/bin/launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null
/bin/launchctl bootstrap "$DOMAIN" "$PLIST" || { print -r -- "could not register $PLIST"; exit 1; }

print -r -- "Autostart installed: the formatter is loaded whenever ZCode starts (it shows up a few seconds after the window)."
print -r -- "Status: launchctl print $DOMAIN/$LABEL    Undo: uninstall.sh"
