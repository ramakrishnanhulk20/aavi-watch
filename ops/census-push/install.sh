#!/bin/sh
# The root check comes first and finds `id` through PATH, so a test can swap it.
[ "$(id -u)" -eq 0 ] || { echo "install: refused, run as root" >&2; exit 1; }
set -eu

here=${0%/*}
[ "$here" != "$0" ] || here=.
here=$(cd "$here" && pwd)
repo=$(cd "$here/../.." && pwd)
program="$repo/dist/census-push.mjs"
app=/home/ubuntu/.kiro/crew/apps/aavi-watch
data="$app/data"

# An agent can write to a folder it owns. Only a root-owned folder is safe to install from.
owner=$(stat -c '%U' "$here") || { echo "install: refused, cannot read the folder owner" >&2; exit 1; }
[ "$owner" = root ] || { echo "install: refused, the folder is not owned by root" >&2; exit 1; }

# -L tests the path itself and does not follow it.
for path in "$program" "$data" "$data/census.jsonl" "$data/fields.jsonl" \
  /opt/aavi-census /opt/aavi-census/census-push.mjs /etc/aavi-census \
  /etc/systemd/system/aavi-census-push.service /etc/systemd/system/aavi-census-push.timer; do
  if [ -L "$path" ]; then
    echo "install: refused, a link is in the way" >&2
    exit 1
  fi
done

if [ ! -f "$program" ]; then
  echo "install: refused, dist/census-push.mjs is missing" >&2
  exit 1
fi
for unit in aavi-census-push.service aavi-census-push.timer; do
  if [ ! -f "$here/$unit" ]; then
    echo "install: refused, $unit is missing" >&2
    exit 1
  fi
done

echo "install: user"
id aavi-census >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin --user-group aavi-census

echo "install: credential folder"
install -d -m 0700 -o root -g root /etc/aavi-census

echo "install: program folder and file"
install -d -m 0755 -o root -g root /opt/aavi-census
install -m 0644 -o root -g root "$program" /opt/aavi-census/census-push.mjs

echo "install: path access"
for dir in /home/ubuntu /home/ubuntu/.kiro /home/ubuntu/.kiro/crew /home/ubuntu/.kiro/crew/apps "$app"; do
  setfacl -m u:aavi-census:x "$dir"
done

echo "install: data access"
setfacl -m u:aavi-census:x "$data"

echo "install: file access"
for name in census.jsonl fields.jsonl; do
  if [ -f "$data/$name" ]; then
    setfacl -m u:aavi-census:r "$data/$name"
  else
    echo "install: skip $name (not there yet, run install again once it exists)"
  fi
done

echo "install: units"
install -m 0644 -o root -g root "$here/aavi-census-push.service" /etc/systemd/system/aavi-census-push.service
install -m 0644 -o root -g root "$here/aavi-census-push.timer" /etc/systemd/system/aavi-census-push.timer
systemctl daemon-reload
systemctl enable aavi-census-push.timer

echo "install: done"
