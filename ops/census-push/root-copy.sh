#!/bin/sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
# Copies the files that root installs from the checkout for the bot pass and the egress rules.
# The root check comes first after PATH and finds `id` through PATH, so a test can swap it.
[ "$(id -u)" -eq 0 ] || { echo "install: refused, run as root" >&2; exit 1; }
set -eu

# Each root is set here once and named nowhere else, so a test can point every one at a temporary folder.
bot=/opt/aavi-bot
units=/etc/systemd/system
sbin=/usr/local/sbin

here=${0%/*}
[ "$here" != "$0" ] || here=.
here=$(cd "$here" && pwd)
repo=$(cd "$here/../.." && pwd)

# One table of what this script makes or copies as root: <kind> <source> <target> <mode>. A dir row
# has - as its source. The gate list and every copy read this table, so a path that is checked and a
# path that is copied cannot differ. No path in a row holds a space.
table="
dir  -                                    $bot                                0755
file $repo/ops/mint-token.mjs             $bot/mint-token.mjs                 0755
file $repo/ops/git-credential-aavi-bot    $bot/git-credential-aavi-bot        0755
file $repo/ops/aavi-bot-token.service     $units/aavi-bot-token.service       0644
file $repo/ops/aavi-bot-token.timer       $units/aavi-bot-token.timer         0644
file $repo/ops/server/aavi-egress.sh      $sbin/aavi-egress.sh                0755
file $repo/ops/server/aavi-egress.service $units/aavi-egress.service          0644
"

# Root copies the paths named here, so no user other than root may be able to write any of them or
# any folder above them. Two gates check that before the first line of output, the first folder or
# the first copy. A refusal line carries no path.
# The gates live in this file, so a tampered root-copy.sh skips them. They protect a checkout where
# only some of the files are writable by others.
refuse_unsafe() {
  echo "install: refused, unsafe" >&2
  exit 1
}

refuse_link() {
  echo "install: refused, a link is in the way" >&2
  exit 1
}

# A link anywhere on a path is refused. -L tests the path itself and does not follow it.
refuse_links() {
  for path in "$@"; do
    if [ -L "$path" ]; then
      refuse_link
    fi
  done
}

# The list: every checkout path the script reads, runs or copies, every target that may already
# exist, and every folder above each of them up to /.
set --
p=$here
while :; do
  set -- "$@" "$p"
  [ "$p" != / ] || break
  p=${p%/*}
  [ -n "$p" ] || p=/
done
while read -r kind src dst mode; do
  [ -n "$kind" ] || continue
  for start in "$src" "$dst"; do
    [ "$start" != - ] || continue
    p=$start
    while :; do
      set -- "$@" "$p"
      [ "$p" != / ] || break
      p=${p%/*}
      [ -n "$p" ] || p=/
    done
  done
done <<EOF
$table
EOF
set -- "$@" "$here/root-copy.sh" "$here/root-only.py"

# A source that is missing is refused before the gates, so a skipped path cannot pass for a checked one.
[ -L "$here/root-only.py" ] || [ -f "$here/root-only.py" ] || { echo "install: refused, a file is missing" >&2; exit 1; }
while read -r kind src dst mode; do
  [ "$kind" = file ] || continue
  [ -L "$src" ] || [ -f "$src" ] || { echo "install: refused, a file is missing" >&2; exit 1; }
done <<EOF
$table
EOF
# A path that does not exist is skipped. Its parents are on the list as well.
left=$#
while [ "$left" -gt 0 ]; do
  p=$1
  shift
  if [ -e "$p" ] || [ -L "$p" ]; then
    set -- "$@" "$p"
  fi
  left=$((left - 1))
done

# Gate_1: plain shell and stat, nothing from the checkout is read, run or sourced. With an ACL the
# group bits of the mode show the mask, so a named entry that can write sets the group write bit.
for p in "$@"; do
  [ ! -L "$p" ] || refuse_link
  owner=$(stat -c %u "$p" 2>/dev/null) || refuse_unsafe
  mode=$(stat -c %a "$p" 2>/dev/null) || refuse_unsafe
  [ "$owner" = 0 ] || refuse_unsafe
  [ $((0$mode & 022)) -eq 0 ] || refuse_unsafe
done

# Gate_2: root-only.py of the checkout checks owner, mode and ACL on an open handle, walking from /
# without following links, on the same list.
python3 -I "$here/root-only.py" "$@" >/dev/null || refuse_unsafe

echo "install: files"
while read -r kind src dst mode; do
  [ -n "$kind" ] || continue
  if [ "$kind" = dir ]; then
    install -d -m "$mode" -o root -g root "$dst"
  else
    install -m "$mode" -o root -g root "$src" "$dst"
  fi
done <<EOF
$table
EOF

echo "install: done"
