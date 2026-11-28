#!/bin/zsh
#
# uninstall.sh — remove the autostart item, the ZCode Markdown launcher and the
# formatter files. ZCode itself is never touched; the live patch (if any)
# disappears on the next normal start of ZCode.
#
set -u
DIR="${0:A:h}"
LAUNCHER="$HOME/Applications/ZCode Markdown.app"
LABEL="io.github.dwindiramadhana.zcode-live-markdown"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [[ -f "$PLIST" ]]; then
  /bin/launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null # also stops the running watcher
  rm -f "$PLIST"
  print -r -- "Removed the autostart item ($LABEL)"
fi
if [[ -d "$LAUNCHER" ]]; then
  rm -rf "$LAUNCHER"
  print -r -- "Removed $LAUNCHER"
fi
if [[ -d "$DIR" && -f "$DIR/composer-format.js" ]]; then
  tmp="${DIR:h}/.zcode-composer-format.removed.$$"
  mv "$DIR" "$tmp" && rm -rf "$tmp"
  print -r -- "Removed $DIR"
fi
print -r -- "Done. Restart ZCode the usual way (Dock / Spotlight) and it runs without the formatter."
