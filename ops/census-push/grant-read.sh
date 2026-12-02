#!/bin/sh
# Runs as root before every push (ExecStartPre=+). Crew's chmod of ~/.kiro/crew zeroes that
# folder's ACL mask, and an app update replaces the app folder and drops its entries.
# Re-applying the entries restores access. It takes no arguments and reads no environment
# input, so the paths below are the only ones it can touch.
set -eu

app=/home/ubuntu/.kiro/crew/apps/aavi-watch
data="$app/data"

# stat does not follow the last component, so a link shows up as "symbolic link".
# Nothing is changed until every check has passed. No path is ever printed.
refuse() {
  echo "grant-read: refused" >&2
  exit 1
}

check() {
  info=$(stat -c '%U %F' "$1" 2>/dev/null) || return 1
  owner=${info%% *}
  kind=${info#* }
  [ "$kind" != "symbolic link" ] || refuse
  [ "$owner" = ubuntu ] || [ "$owner" = root ] || refuse
}

for dir in /home /home/ubuntu /home/ubuntu/.kiro /home/ubuntu/.kiro/crew \
  /home/ubuntu/.kiro/crew/apps "$app" "$data"; do
  check "$dir" || refuse
done

# A census file that is not there yet is skipped. Any other stat failure on one is a refusal
# only if the file is a link or has a foreign owner, which check already covers.
files=
for name in census.jsonl fields.jsonl; do
  if check "$data/$name"; then
    files="$files $name"
  fi
done

# -P never follows a link at the last component. Without -n, setfacl recalculates the mask,
# which is what makes the entry effective again after Crew's chmod.
for dir in /home/ubuntu /home/ubuntu/.kiro /home/ubuntu/.kiro/crew \
  /home/ubuntu/.kiro/crew/apps "$app" "$data"; do
  setfacl -P -m u:aavi-census:x "$dir" >/dev/null 2>&1 || { echo "grant-read: fail acl" >&2; exit 1; }
done

for name in $files; do
  setfacl -P -m u:aavi-census:r "$data/$name" >/dev/null 2>&1 || { echo "grant-read: fail acl" >&2; exit 1; }
done
