#!/bin/sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
# The root check comes first after PATH and finds `id` through PATH, so a test can swap it.
[ "$(id -u)" -eq 0 ] || { echo "install: refused, run as root" >&2; exit 1; }
set -eu

# Each root is set here once and named nowhere else, so a test can point every one at a temporary folder.
opt=/opt/aavi-census
state=/var/lib/aavi-census
units=/etc/systemd/system
etc=/etc/aavi-census
app=/home/ubuntu/.kiro/crew/apps/aavi-watch

here=${0%/*}
[ "$here" != "$0" ] || here=.
here=$(cd "$here" && pwd)
repo=$(cd "$here/../.." && pwd)
program="$repo/dist/census-push.mjs"
data="$app/data"

# One table of what this script makes or copies as root: <kind> <source> <target> <mode>. A dir row
# has - as its source. The gate list and every copy read this table, so a path that is checked and a
# path that is copied cannot differ. No path in a row holds a space.
table="
dir  -                           $opt                                 0755
file $here/root-only.py          $opt/root-only.py                    0755
file $program                    $opt/census-push.mjs                 0644
file $here/stage-census.py       $opt/stage-census.py                 0755
file $here/strip-acl.py          $opt/strip-acl.py                    0755
dir  -                           $etc                                 0700
dir  -                           $state                               0750
dir  -                           $state/staging                       0750
file $here/aavi-census-push.service $units/aavi-census-push.service   0644
file $here/aavi-census-push.timer   $units/aavi-census-push.timer     0644
"

# Root runs, reads and copies the paths named here, so no user other than root may be able to
# write any of them or any folder above them. Two gates check that before the first line of output,
# the first folder or the first copy. A refusal line carries no path.
# The gates live in this file, so a tampered install.sh skips them. They protect a checkout where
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
p=$repo/ops/server
while :; do
  set -- "$@" "$p"
  [ "$p" != / ] || break
  p=${p%/*}
  [ -n "$p" ] || p=/
done
set -- "$@" "$here/install.sh" "$repo/ops/mint-token.mjs"
for file in "$repo"/ops/server/*; do
  [ ! -e "$file" ] || set -- "$@" "$file"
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
refuse_links "$data" "$data/census.jsonl" "$data/fields.jsonl"

while read -r kind src dst mode; do
  [ "$kind" = file ] || continue
  if [ ! -f "$src" ]; then
    echo "install: refused, ${src##*/} is missing" >&2
    exit 1
  fi
done <<EOF
$table
EOF

# Gate_2: root-only.py of the checkout checks owner, mode and ACL on an open handle, walking from /
# without following links, on the same list.
python3 -I "$here/root-only.py" "$@" >/dev/null || refuse_unsafe

# Makes the rows whose target is $1 or under it, in table order, and leaves their targets in $made.
# Rows under $state belong to group aavi-census, which the user step creates first.
copy_rows() {
  made=
  while read -r kind src dst mode; do
    case "$dst" in
      "$1" | "$1"/*) ;;
      *) continue ;;
    esac
    grp=root
    case "$dst" in
      "$state" | "$state"/*) grp=aavi-census ;;
    esac
    if [ "$kind" = dir ]; then
      install -d -m "$mode" -o root -g "$grp" "$dst"
    else
      install -m "$mode" -o root -g "$grp" "$src" "$dst"
    fi
    made="$made $dst"
  done <<EOF
$table
EOF
}

echo "install: program folder and files"
copy_rows "$opt"
rm -f "$opt/grant-read.sh"
python3 -I "$opt/root-only.py" "$@" $made >/dev/null || refuse_unsafe

echo "install: user"
id aavi-census >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin --user-group aavi-census

echo "install: credential folder"
copy_rows "$etc"

echo "install: staging folder"
copy_rows "$state"
python3 -I "$opt/root-only.py" $made >/dev/null || refuse_unsafe

echo "install: old access entries"
python3 -I "$opt/strip-acl.py" --uid-of aavi-census

echo "install: units"
copy_rows "$units"
python3 -I "$opt/root-only.py" $made >/dev/null || refuse_unsafe
systemctl daemon-reload
systemctl enable aavi-census-push.timer

echo "install: done"
