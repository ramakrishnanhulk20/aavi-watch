#!/bin/sh
# ONBOARD <key> <url>  or  FIX <key>
# Refuses a bad key, a bad url, an already-open PR for the key, or more than 3 runs today.
# Starts a one-off agent job, pauses it, then triggers it once.
#
# Refusal lines name a fixed kind only. They never echo the key, the url,
# a response body or the Bot_Pass.

LC_ALL=C
export LC_ALL

CLONE=/home/ubuntu/aavi-onboard
TOKEN_FILE=/run/aavi-bot/token
DATA_DIR="$HOME/.kiro/crew/apps/aavi-watch/data"
STATE_DIR=/home/ubuntu/.aavi-watch-state
LOCK_FILE="$STATE_DIR/fix.lock"
RUNS_FILE="$STATE_DIR/onboard-runs.jsonl"
REPO=ramakrishnanhulk20/aavi
MAX_PER_DAY=3

usage() {
  echo "usage: onboard.sh ONBOARD <key> <url> | FIX <key>" >&2
  exit 2
}

refuse() {
  echo "onboard: refused $1" >&2
  exit 1
}

# The state folder sits where an agent cannot write, but the check is cheap.
# -L tests the path itself and never follows it. The line holds the fixed word
# only, so it never shows a path or a link target.
refuse_links() {
  if [ -L "$STATE_DIR" ] || [ -L "$RUNS_FILE" ]; then
    echo "onboard: refused" >&2
    exit 1
  fi
  if [ -e "$RUNS_FILE" ] && [ ! -f "$RUNS_FILE" ]; then
    echo "onboard: refused" >&2
    exit 1
  fi
}

# 1. Parse the form.
form=${1-}
case "$form" in
  ONBOARD)
    [ "$#" -eq 3 ] || usage
    kind=onboard
    url=$3
    ;;
  FIX)
    [ "$#" -eq 2 ] || usage
    kind=fix
    url=
    ;;
  *)
    usage
    ;;
esac
key=$2

# 2. Key_Pattern ^[a-z][a-z0-9]{0,31}$ on the raw argument. A glob star spans
# newlines, so a newline anywhere falls under *[!a-z0-9]*.
case "$key" in
  ""|[!a-z]*|*[!a-z0-9]*) refuse bad-key ;;
esac
[ "${#key}" -le 32 ] || refuse bad-key

# The url goes into the agent's request, so it must be one plain https word.
# Same place as the key check: nothing runs for a bad url.
if [ "$kind" = onboard ]; then
  case "$url" in
    https://*) ;;
    *) refuse bad-url ;;
  esac
  case "$url" in
    *[[:space:][:cntrl:]]*) refuse bad-url ;;
  esac
  [ "${#url}" -le 2000 ] || refuse bad-url
fi

# A FIX run takes the lock before it looks at GitHub, so the Gateway and this
# script never start two agent sessions at once. noclobber makes the create
# atomic (O_EXCL), and it also fails on a link planted at the lock path. The
# trap frees the lock on every exit, including each refusal below. A lock that
# this script did not take is never removed.
holding=0
release_lock() {
  if [ "$holding" -eq 1 ]; then
    rm -f "$LOCK_FILE"
    holding=0
  fi
}
if [ "$kind" = fix ]; then
  refuse_links
  mkdir -p "$STATE_DIR" || refuse record-failed
  chmod 700 "$STATE_DIR" 2>/dev/null
  refuse_links
  trap release_lock EXIT
  if ! ( set -C; : > "$LOCK_FILE" ) 2>/dev/null; then
    trap - EXIT
    refuse lock-held
  fi
  holding=1
fi

# 3. Open pull request for this key, from either branch form.
for prefix in onboard fix; do
  [ -r "$TOKEN_FILE" ] || refuse github-unreachable
  token=$(cat "$TOKEN_FILE") || refuse github-unreachable
  [ -n "$token" ] || refuse github-unreachable
  reply=$(printf 'header = "Authorization: Bearer %s"\n' "$token" | curl -sS -f --max-time 30 -K - \
    -H "Accept: application/vnd.github+json" \
    -G "https://api.github.com/repos/$REPO/pulls" \
    --data-urlencode "state=open" \
    --data-urlencode "head=ramakrishnanhulk20:crew/$prefix-$key" 2>/dev/null) || refuse github-unreachable
  token=
  compact=$(printf '%s' "$reply" | tr -d ' \t\r\n')
  case "$compact" in
    "[]") ;;
    "["*) refuse open-pr ;;
    *) refuse github-unreachable ;;
  esac
done

# 4. Runs started today (UTC).
today=$(date -u +%Y-%m-%d)
count=0
refuse_links
if [ -f "$RUNS_FILE" ]; then
  count=$(grep -c "\"at\":\"$today" "$RUNS_FILE")
fi
[ "$count" -lt "$MAX_PER_DAY" ] || refuse daily-limit

# 5. Refresh the clone.
git -C "$CLONE" fetch origin main >/dev/null 2>&1 || refuse fetch-failed

# 6. Record this attempt before starting the job.
refuse_links
mkdir -p "$STATE_DIR" || refuse record-failed
chmod 700 "$STATE_DIR" 2>/dev/null
refuse_links
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"at":"%s","key":"%s","kind":"%s"}\n' "$now" "$key" "$kind" >> "$RUNS_FILE" || refuse record-failed

# 7. The one command template.
stamp=$(date -u +%Y%m%d%H%M%S)
if [ "$kind" = onboard ]; then
  request="ONBOARD $key $url"
else
  request="FIX $key"
fi
out=$(kirocrew cron add "aavi-watch-onboard-$key-$stamp" "$request" \
  --agent aavi-onboarder --project-path /home/ubuntu/aavi-onboard \
  --approval-mode auto --timeout-secs 3600 --no-persistent-session --every 86400) || refuse cron-add-failed

# The job id is the word right after "Added job: " on the line that starts so.
# Crew may print warning lines after it. With no usable id Crew made nothing we
# can name, so there is nothing to remove.
job=
while IFS= read -r line; do
  case "$line" in
    "Added job: "*)
      rest=${line#Added job: }
      job=${rest%% *}
      break
      ;;
  esac
done <<EOF
$out
EOF
case "$job" in
  *[!a-f0-9]*) refuse cron-add-failed ;;
esac
[ "${#job}" -ge 6 ] && [ "${#job}" -le 12 ] || refuse cron-add-failed

# 8. Pause first, then trigger once. Crew runs a paused job when triggered, so
# it does not run again on its own. A failure after the job exists removes it.
if ! kirocrew cron pause "$job" >/dev/null; then
  kirocrew cron remove "$job" >/dev/null 2>&1
  refuse pause-failed
fi
if ! kirocrew cron trigger "$job" >/dev/null; then
  kirocrew cron remove "$job" >/dev/null 2>&1
  refuse trigger-failed
fi
# 9. Report.
echo "job: $job"
echo "record: $DATA_DIR/agent-runs/ (file ending -$key.json)"
