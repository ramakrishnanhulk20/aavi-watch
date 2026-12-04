#!/bin/sh
# ONBOARD <key> <url>  or  FIX <key>
# Refuses a bad key, a bad url, an already-open PR for the key, or a full day's cap.
# Starts a one-off agent job, pauses it, then triggers it once.
#
# Refusal lines name a fixed kind only. They never echo the key, the url,
# a response body or the Bot_Pass.

# Runs as ubuntu outside the Sandbox. The Sandbox can write a few folders under ubuntu's home,
# the exceptions in ops/server/README.md section c. So the tools are named by absolute path,
# PATH is fixed first, curl is told to read no .curlrc, and no file under the home is read as a setting.
PATH=/usr/bin:/bin
export PATH
LC_ALL=C
export LC_ALL

TOKEN_FILE=/run/aavi-bot/token
DATA_DIR=/home/ubuntu/.kiro/crew/apps/aavi-watch/data
STATE_DIR=/home/ubuntu/.aavi-watch-state
RUNS_FILE="$STATE_DIR/onboard-runs.jsonl"
REPO=ramakrishnanhulk20/aavi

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

# Key_Pattern ^[a-z][a-z0-9]{0,31}$ on the raw argument. A glob star spans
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

# Open pull request for this key, from either branch form.
for prefix in onboard fix; do
  [ -r "$TOKEN_FILE" ] || refuse github-unreachable
  token=$(cat "$TOKEN_FILE") || refuse github-unreachable
  [ -n "$token" ] || refuse github-unreachable
  reply=$(printf 'header = "Authorization: Bearer %s"\n' "$token" | /usr/bin/curl -q -sS -f --max-time 30 -K - \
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

# The daily cap. The Gateway counts with the same Python code, so one rule
# decides. Anything but exactly ok or limit with exit 0 stops the run.
refuse_links
answer=$(/usr/bin/python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/dailycap.py check 2>/dev/null) || refuse cap-unknown
case "$answer" in
  limit) refuse daily-limit ;;
  ok) ;;
  *) refuse cap-unknown ;;
esac

# Take the single agent lease before any job exists. The full-path form is
# used because -I drops the current folder from the import path, so -m cannot
# find the module. The helper prints its own refusal word, which is hidden here
# so the script prints exactly one. This script never removes a lease: the
# helper only creates one, and a lease it did not write is not ours to touch.
if ! /usr/bin/python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/lease.py write "$kind" "$key" script >/dev/null 2>&1; then
  echo held
  exit 1
fi

# Record this attempt before starting the job.
refuse_links
mkdir -p "$STATE_DIR" || refuse record-failed
chmod 700 "$STATE_DIR" 2>/dev/null
refuse_links
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"at":"%s","key":"%s","kind":"%s"}\n' "$now" "$key" "$kind" >> "$RUNS_FILE" || refuse record-failed

stamp=$(date -u +%Y%m%d%H%M%S)
SKILL_PATH=/home/ubuntu/.kiro/crew/apps/aavi-watch/skills/onboard-city/SKILL.md
if [ "$kind" = onboard ]; then
  request="$SKILL_PATH Read this file first, then follow it. Before anything else, run git fetch origin main and start your work from origin/main. ONBOARD $key $url"
else
  request="$SKILL_PATH Read this file first, then follow it. Before anything else, run git fetch origin main and start your work from origin/main. FIX $key"
fi
out=$(/home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron add "aavi-watch-onboard-$key-$stamp" "$request" \
  --agent aavi-onboarder --project-path /home/ubuntu/aavi-onboard \
  --approval-mode auto --timeout-secs 3600 --no-persistent-session \
  --minimal-context --every 86400) || refuse cron-add-failed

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

# Pause first, then trigger once. Crew runs a paused job when triggered, so
# it does not run again on its own. A failure after the job exists removes it.
if ! /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron pause "$job" >/dev/null; then
  /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron remove "$job" >/dev/null 2>&1
  refuse pause-failed
fi
if ! /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron trigger "$job" >/dev/null; then
  /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron remove "$job" >/dev/null 2>&1
  refuse trigger-failed
fi
echo "job: $job"
echo "record: $DATA_DIR/agent-runs/ (file ending -$key.json)"
