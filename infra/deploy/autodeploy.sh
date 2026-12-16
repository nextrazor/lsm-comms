#!/usr/bin/env bash
set -euo pipefail

CONFIG_FILE="/var/lib/lsm-comms-autodeploy/config.env"
FORCE=false
FORCE_DURING_CALLS=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --config)
      CONFIG_FILE="${2:?--config requires a path}"
      shift 2
      ;;
    --force)
      FORCE=true
      shift
      ;;
    --force-during-calls)
      FORCE_DURING_CALLS=true
      shift
      ;;
    -h|--help)
      echo "Usage: autodeploy.sh [--config <path>] [--force] [--force-during-calls]"
      exit 0
      ;;
    *)
      echo "autodeploy: unknown option '$1'" >&2
      exit 2
      ;;
  esac
done

test -r "$CONFIG_FILE" || { echo "autodeploy: config file '$CONFIG_FILE' is missing or unreadable" >&2; exit 1; }

set -a
# shellcheck source=/dev/null
source "$CONFIG_FILE"
set +a

REPO_URL="${REPO_URL:?REPO_URL must be set in $CONFIG_FILE}"
BRANCH="${BRANCH:-main}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/lsm-comms}"
STATE_DIR="${STATE_DIR:-/var/lib/lsm-comms-autodeploy}"
SSH_KEY_PATH="${SSH_KEY_PATH:-}"
SSH_KNOWN_HOSTS="${SSH_KNOWN_HOSTS:-}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-lsm-comms}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
DEPLOY_SCRIPT_OVERRIDE="${DEPLOY_SCRIPT_OVERRIDE:-}"
CHECK_ACTIVE_CALLS_SCRIPT="${CHECK_ACTIVE_CALLS_SCRIPT:-}"
FORCE_DEPLOY_DURING_CALLS="${FORCE_DEPLOY_DURING_CALLS:-false}"
if [[ "$FORCE_DURING_CALLS" == true ]]; then
  FORCE_DEPLOY_DURING_CALLS=true
fi
DEFERRED_EXIT_CODE=75

mkdir -p "$STATE_DIR/state" "$STATE_DIR/repo" "$STATE_DIR/bin"

exec 9>"$STATE_DIR/deploy.lock"
flock -n 9 || { echo "autodeploy: another run is in progress, exiting"; exit 0; }

if [[ -n "$SSH_KEY_PATH" ]]; then
  test -r "$SSH_KEY_PATH" || { echo "autodeploy: SSH_KEY_PATH '$SSH_KEY_PATH' is missing or unreadable" >&2; exit 1; }
  test -r "$SSH_KNOWN_HOSTS" || { echo "autodeploy: SSH_KNOWN_HOSTS '$SSH_KNOWN_HOSTS' is missing or unreadable" >&2; exit 1; }
  printf -v GIT_SSH_COMMAND 'ssh -i %q -o IdentitiesOnly=yes -o UserKnownHostsFile=%q -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=15' \
    "$SSH_KEY_PATH" "$SSH_KNOWN_HOSTS"
  export GIT_SSH_COMMAND
fi

remote_sha=$(git ls-remote --heads "$REPO_URL" "refs/heads/$BRANCH" | awk 'NR==1 {print $1}')
[[ "$remote_sha" =~ ^[0-9a-f]{40}$ ]] || {
  echo "autodeploy: failed to resolve 40-hex commit SHA for refs/heads/$BRANCH from $REPO_URL (got '$remote_sha')" >&2
  exit 1
}

read_state() {
  local f="$STATE_DIR/state/$1"
  if [[ -r "$f" ]]; then
    tr -d '\r\n[:space:]' < "$f"
  fi
}

last_deployed_sha=$(read_state "last_deployed_sha")
last_failed_sha=$(read_state "last_failed_sha")
last_skipped_sha=$(read_state "last_skipped_sha")

if [[ "$FORCE" != true ]]; then
  if [[ "$remote_sha" == "$last_deployed_sha" ]]; then
    exit 0
  fi
  if [[ "$remote_sha" == "$last_failed_sha" ]]; then
    exit 0
  fi
  if [[ "$remote_sha" == "$last_skipped_sha" ]]; then
    exit 0
  fi
fi

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] autodeploy: new candidate $remote_sha on $BRANCH"

record_deferred() {
  local sha="$1"
  local reason="$2"
  local prev_deferred
  prev_deferred=$(read_state "deferred_sha")
  local now_iso
  now_iso=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  printf '%s\n' "$sha" > "$STATE_DIR/state/deferred_sha"
  printf '%s\n' "$reason" > "$STATE_DIR/state/deferred_reason"
  if [[ "$prev_deferred" != "$sha" || ! -r "$STATE_DIR/state/deferred_since" ]]; then
    printf '%s\n' "$now_iso" > "$STATE_DIR/state/deferred_since"
  fi
}

clear_deferred() {
  rm -f "$STATE_DIR/state/deferred_sha" "$STATE_DIR/state/deferred_reason" "$STATE_DIR/state/deferred_since"
}

resolve_call_guard_script() {
  if [[ -n "$CHECK_ACTIVE_CALLS_SCRIPT" && -x "$CHECK_ACTIVE_CALLS_SCRIPT" ]]; then
    printf '%s\n' "$CHECK_ACTIVE_CALLS_SCRIPT"
    return 0
  fi
  local candidate
  for candidate in \
    "$STATE_DIR/bin/check-active-calls.sh" \
    "$DEPLOY_DIR/infra/deploy/check-active-calls.sh"; do
    if [[ -x "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

if [[ "$FORCE_DEPLOY_DURING_CALLS" != "true" && "$FORCE_DEPLOY_DURING_CALLS" != "1" ]]; then
  if call_guard=$(resolve_call_guard_script); then
    set +e
    guard_out=$(FORCE_DEPLOY_DURING_CALLS="$FORCE_DEPLOY_DURING_CALLS" "$call_guard" 2>&1)
    guard_rc=$?
    set -e
    if [[ $guard_rc -eq $DEFERRED_EXIT_CODE ]]; then
      record_deferred "$remote_sha" "${guard_out:-Active calls in progress}"
      echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] autodeploy: deferring $remote_sha while meetings/calls are active (${guard_out:-active calls}); will retry automatically after completion"
      exit 0
    fi
  fi
fi

if [[ ! -d "$STATE_DIR/repo/.git" ]]; then
  rm -rf "$STATE_DIR/repo"
  git clone --depth=1 --branch "$BRANCH" "$REPO_URL" "$STATE_DIR/repo"
else
  git -C "$STATE_DIR/repo" remote set-url origin "$REPO_URL"
  git -C "$STATE_DIR/repo" fetch --depth=1 origin "$BRANCH"
  git -C "$STATE_DIR/repo" checkout -B "$BRANCH" FETCH_HEAD
  git -C "$STATE_DIR/repo" reset --hard FETCH_HEAD
  git -C "$STATE_DIR/repo" clean -fdx
fi

echo "autodeploy: checked out $(git -C "$STATE_DIR/repo" log -1 --oneline)"

required_files=(
  "docker-compose.prod.yml"
  "Dockerfile.api"
  "Dockerfile.web"
  "packages/shared/package.json"
  "apps/api/package.json"
  "apps/web/package.json"
)
missing_files=()
for rel in "${required_files[@]}"; do
  if [[ ! -f "$STATE_DIR/repo/$rel" ]]; then
    missing_files+=("$rel")
  fi
done

if (( ${#missing_files[@]} > 0 )); then
  echo "autodeploy: commit $remote_sha is missing required deployable files (${missing_files[*]}); skipping without modifying $DEPLOY_DIR"
  printf '%s\n' "$remote_sha" > "$STATE_DIR/state/last_skipped_sha"
  exit 0
fi

exclude_file=""
for candidate in \
  "$STATE_DIR/repo/infra/deploy/rsync-exclude" \
  "$STATE_DIR/bin/rsync-exclude" \
  "$DEPLOY_DIR/infra/deploy/rsync-exclude"; do
  if [[ -r "$candidate" ]]; then
    exclude_file="$candidate"
    break
  fi
done
test -n "$exclude_file" || { echo "autodeploy: could not locate rsync-exclude" >&2; exit 1; }

mkdir -p "$DEPLOY_DIR"
rsync -az --delete --exclude-from="$exclude_file" "$STATE_DIR/repo/" "$DEPLOY_DIR/"

# Atomically self-update local bin copies so future improvements apply on next run
for fname in autodeploy.sh deploy-local.sh build-publish-clients.sh check-active-calls.sh rsync-exclude; do
  src="$DEPLOY_DIR/infra/deploy/$fname"
  if [[ -f "$src" ]]; then
    mode=0644
    [[ "$fname" == *.sh ]] && mode=0755
    tmp_dst="$STATE_DIR/bin/.${fname}.tmp.$$"
    install -m "$mode" "$src" "$tmp_dst"
    mv -f "$tmp_dst" "$STATE_DIR/bin/$fname"
  fi
done

deploy_script=""
if [[ -n "$DEPLOY_SCRIPT_OVERRIDE" ]]; then
  deploy_script="$DEPLOY_SCRIPT_OVERRIDE"
elif [[ -x "$DEPLOY_DIR/infra/deploy/deploy-local.sh" ]]; then
  deploy_script="$DEPLOY_DIR/infra/deploy/deploy-local.sh"
elif [[ -x "$STATE_DIR/bin/deploy-local.sh" ]]; then
  deploy_script="$STATE_DIR/bin/deploy-local.sh"
fi
test -x "$deploy_script" || { echo "autodeploy: deploy script '$deploy_script' is missing or not executable" >&2; exit 1; }

commit_ts=$(git -C "$STATE_DIR/repo" show -s --format=%ct HEAD 2>/dev/null || date +%s)
[[ "$commit_ts" =~ ^[0-9]+$ ]] || commit_ts=$(date +%s)
commit_build_num=$(( commit_ts / 60 ))
commit_notes=$(git -C "$STATE_DIR/repo" show -s --format=%s HEAD 2>/dev/null || true)

set +e
DEPLOY_DIR="$DEPLOY_DIR" \
  COMPOSE_PROJECT_NAME="$COMPOSE_PROJECT_NAME" \
  HEALTHCHECK_URL="$HEALTHCHECK_URL" \
  COMMIT_BUILD_NUMBER="$commit_build_num" \
  COMMIT_RELEASE_NOTES="$commit_notes" \
  FORCE_DEPLOY_DURING_CALLS="$FORCE_DEPLOY_DURING_CALLS" \
  CHECK_ACTIVE_CALLS_SCRIPT="$CHECK_ACTIVE_CALLS_SCRIPT" \
  "$deploy_script" "$remote_sha"
deploy_rc=$?
set -e

if [[ $deploy_rc -eq 0 ]]; then
  printf '%s\n' "$remote_sha" > "$STATE_DIR/state/last_deployed_sha"
  rm -f "$STATE_DIR/state/last_failed_sha" "$STATE_DIR/state/last_skipped_sha"
  clear_deferred
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] autodeploy: completed $remote_sha"
elif [[ $deploy_rc -eq $DEFERRED_EXIT_CODE ]]; then
  record_deferred "$remote_sha" "Deferred by deploy-local call guard (active calls during rollout)"
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] autodeploy: deferred $remote_sha until active meetings finish; will retry automatically"
  exit 0
else
  printf '%s\n' "$remote_sha" > "$STATE_DIR/state/last_failed_sha"
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] autodeploy: failed $remote_sha (exit=$deploy_rc)" >&2
  exit 1
fi
