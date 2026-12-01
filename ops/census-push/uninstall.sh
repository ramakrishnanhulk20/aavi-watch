#!/bin/sh
# The root check comes first and finds `id` through PATH, so a test can swap it.
[ "$(id -u)" -eq 0 ] || { echo "uninstall: refused, run as root" >&2; exit 1; }
set -eu

app=/home/ubuntu/.kiro/crew/apps/aavi-watch
data="$app/data"

echo "uninstall: timer"
systemctl disable --now aavi-census-push.timer || true

echo "uninstall: units"
rm -f /etc/systemd/system/aavi-census-push.service /etc/systemd/system/aavi-census-push.timer || true
systemctl daemon-reload || true

echo "uninstall: ACLs"
for name in census.jsonl fields.jsonl; do
  setfacl -x u:aavi-census "$data/$name" || true
done
setfacl -x d:u:aavi-census "$data" || true
setfacl -x u:aavi-census "$data" || true
for dir in "$app" /home/ubuntu/.kiro/crew/apps /home/ubuntu/.kiro/crew /home/ubuntu/.kiro /home/ubuntu; do
  setfacl -x u:aavi-census "$dir" || true
done

echo "uninstall: program"
rm -rf /opt/aavi-census || true

echo "uninstall: credential"
rm -rf /etc/aavi-census || true

echo "uninstall: user"
userdel aavi-census || true

echo "uninstall: done"
