#!/bin/sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
# The script sets and exports its own PATH, so no tool lookup depends on the caller. The root check
# comes first after it and finds `id` through PATH, so a test can swap it.
[ "$(id -u)" -eq 0 ] || { echo "uninstall: refused, run as root" >&2; exit 1; }
set -eu

# Each root is set here once and named nowhere else, so a test can point every one at a temporary folder.
# The names are the ones install.sh uses for the same folders.
opt=/opt/aavi-census
state=/var/lib/aavi-census
units=/etc/systemd/system
etc=/etc/aavi-census

here=${0%/*}
[ "$here" != "$0" ] || here=.
here=$(cd "$here" && pwd)

# Root runs this file, so no user other than root may be able to write it, root-only.py beside it
# or any folder above them. Two gates check that before the first change. A refusal line carries no path.
# The gates live in this file, so a tampered uninstall.sh skips them. They protect a checkout where
# only some of the files are writable by others.
refuse_unsafe() {
  echo "uninstall: refused, unsafe" >&2
  exit 1
}

refuse_link() {
  echo "uninstall: refused, a link is in the way" >&2
  exit 1
}

# The list: the script, root-only.py and every folder above them up to /.
set --
p=$here
while :; do
  set -- "$@" "$p"
  [ "$p" != / ] || break
  p=${p%/*}
  [ -n "$p" ] || p=/
done
set -- "$@" "$here/uninstall.sh" "$here/root-only.py"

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

echo "uninstall: timer"
systemctl disable --now aavi-census-push.timer || true

echo "uninstall: units"
rm -f "$units/aavi-census-push.service" "$units/aavi-census-push.timer" || true
systemctl daemon-reload || true

echo "uninstall: staging"
rm -rf "$state" || true

echo "uninstall: program"
rm -rf "$opt" || true

echo "uninstall: credential"
rm -rf "$etc" || true

echo "uninstall: user"
userdel aavi-census || true

echo "uninstall: done"
