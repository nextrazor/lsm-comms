#!/usr/bin/env bash
set -euo pipefail

revision=""
FORCE_DEPLOY_DURING_CALLS="${FORCE_DEPLOY_DURING_CALLS:-false}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --force-during-calls)
      FORCE_DEPLOY_DURING_CALLS=true
      shift
      ;;
    -h|--help)
      echo "Usage: deploy-local.sh [--force-during-calls] [revision]"
      exit 0
      ;;
    -*)
      echo "deploy-local: unknown option '$1'" >&2
      exit 2
      ;;
    *)
      if [[ -z "$revision" ]]; then
        revision="$1"
      fi
      shift
      ;;
  esac
done
revision="${revision:-manual-$(date -u +%Y%m%dT%H%M%SZ)}"

DEPLOY_DIR="${DEPLOY_DIR:-/opt/lsm-comms}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-lsm-comms}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
API_CONTAINER="${API_CONTAINER:-lsm-prod-api}"
WEB_CONTAINER="${WEB_CONTAINER:-lsm-prod-web}"
AI_AGENT_CONTAINER="${AI_AGENT_CONTAINER:-lsm-prod-ai-agent}"
COMMIT_BUILD_NUMBER="${COMMIT_BUILD_NUMBER:-}"
COMMIT_RELEASE_NOTES="${COMMIT_RELEASE_NOTES:-}"
AUTO_BUILD_CLIENT_RELEASES="${AUTO_BUILD_CLIENT_RELEASES:-}"
FORCE_CLIENT_BUILD="${FORCE_CLIENT_BUILD:-}"
CHECK_ACTIVE_CALLS_SCRIPT="${CHECK_ACTIVE_CALLS_SCRIPT:-}"
DEPLOY_WAIT_POLL_SEC="${DEPLOY_WAIT_POLL_SEC:-15}"
DEPLOY_POST_BUILD_WAIT_MAX_SEC="${DEPLOY_POST_BUILD_WAIT_MAX_SEC:-600}"
DEPLOY_QUIET_CONFIRM_SEC="${DEPLOY_QUIET_CONFIRM_SEC:-5}"
DEFERRED_EXIT_CODE=75

log() {
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] deploy: $*"
}

fail() {
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] deploy ERROR: $*" >&2
  exit 1
}

compose() {
  local -a args=(
    --project-name "$COMPOSE_PROJECT_NAME"
    --project-directory "$DEPLOY_DIR"
    --env-file "$DEPLOY_DIR/.env"
    -f "$DEPLOY_DIR/docker-compose.prod.yml"
  )
  if [[ -f "$DEPLOY_DIR/docker-compose.override.yml" ]]; then
    args+=(-f "$DEPLOY_DIR/docker-compose.override.yml")
  fi
  docker compose "${args[@]}" "$@"
}

extract_image_repo() {
  local img="$1"
  local last_part="${img##*/}"
  if [[ "$last_part" == *:* ]]; then
    printf '%s\n' "${img%:*}"
  else
    printf '%s\n' "$img"
  fi
}

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

resolve_call_guard_script() {
  if [[ -n "$CHECK_ACTIVE_CALLS_SCRIPT" && -x "$CHECK_ACTIVE_CALLS_SCRIPT" ]]; then
    printf '%s\n' "$CHECK_ACTIVE_CALLS_SCRIPT"
    return 0
  fi
  local candidate
  for candidate in \
    "$SCRIPT_DIR/check-active-calls.sh" \
    "$DEPLOY_DIR/infra/deploy/check-active-calls.sh"; do
    if [[ -x "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

is_call_guard_forced() {
  [[ "$FORCE_DEPLOY_DURING_CALLS" == "true" || "$FORCE_DEPLOY_DURING_CALLS" == "1" ]]
}

run_call_guard() {
  local confirm_sec="${1:-0}"
  if is_call_guard_forced; then
    echo "forced bypass"
    return 0
  fi
  local guard
  if ! guard=$(resolve_call_guard_script); then
    echo "call guard script not found"
    return 0
  fi
  local -a guard_args=()
  if (( confirm_sec > 0 )); then
    guard_args+=(--confirm-quiet "$confirm_sec")
  fi
  API_CONTAINER="$API_CONTAINER" \
    AI_AGENT_CONTAINER="$AI_AGENT_CONTAINER" \
    FORCE_DEPLOY_DURING_CALLS="$FORCE_DEPLOY_DURING_CALLS" \
    "$guard" "${guard_args[@]}"
}

# Preflight checks
test -d "$DEPLOY_DIR" || fail "DEPLOY_DIR '$DEPLOY_DIR' does not exist"
test -r "$DEPLOY_DIR/.env" || fail "$DEPLOY_DIR/.env is missing or unreadable"
test -r "$DEPLOY_DIR/docker-compose.prod.yml" || fail "$DEPLOY_DIR/docker-compose.prod.yml is missing"
test -r "$DEPLOY_DIR/Dockerfile.api" || fail "$DEPLOY_DIR/Dockerfile.api is missing"
test -r "$DEPLOY_DIR/Dockerfile.web" || fail "$DEPLOY_DIR/Dockerfile.web is missing"

web_port=$(awk -F= '/^LSM_WEB_BIND_PORT=/{val=$2; gsub(/[\r\n"'\''[:space:]]/, "", val); print val; exit}' "$DEPLOY_DIR/.env")
web_port="${web_port:-8080}"
[[ "$web_port" =~ ^[0-9]+$ ]] || fail "Invalid LSM_WEB_BIND_PORT in .env: '$web_port'"

# Gate 1: Do not start heavy Docker builds or rollout while meetings/calls are active.
if ! is_call_guard_forced; then
  set +e
  pre_guard_out=$(run_call_guard 0 2>&1)
  pre_guard_rc=$?
  set -e
  if [[ $pre_guard_rc -eq $DEFERRED_EXIT_CODE ]]; then
    log "Deferring build and rollout for revision '$revision': active calls in progress (${pre_guard_out:-busy})"
    exit "$DEFERRED_EXIT_CODE"
  fi
fi

# Snapshot actually-running container image IDs to :prev for rollback (safe even across deferred pre-builds)
api_image=$(docker inspect --format '{{.Config.Image}}' "$API_CONTAINER" 2>/dev/null || true)
api_running_id=$(docker inspect --format '{{.Image}}' "$API_CONTAINER" 2>/dev/null || true)
api_image="${api_image:-${COMPOSE_PROJECT_NAME}-api:latest}"
api_repo=$(extract_image_repo "$api_image")
api_latest="${api_repo}:latest"
api_prev="${api_repo}:prev"
has_prev_api=false
api_snap_src="${api_running_id:-$api_image}"
if docker image inspect "$api_snap_src" >/dev/null 2>&1; then
  docker tag "$api_snap_src" "$api_prev"
  has_prev_api=true
fi

web_image=$(docker inspect --format '{{.Config.Image}}' "$WEB_CONTAINER" 2>/dev/null || true)
web_running_id=$(docker inspect --format '{{.Image}}' "$WEB_CONTAINER" 2>/dev/null || true)
web_image="${web_image:-${COMPOSE_PROJECT_NAME}-web:latest}"
web_repo=$(extract_image_repo "$web_image")
web_latest="${web_repo}:latest"
web_prev="${web_repo}:prev"
has_prev_web=false
web_snap_src="${web_running_id:-$web_image}"
if docker image inspect "$web_snap_src" >/dev/null 2>&1; then
  docker tag "$web_snap_src" "$web_prev"
  has_prev_web=true
fi

has_ai_agent=false
has_prev_ai=false
if [[ -f "$DEPLOY_DIR/Dockerfile.ai-agent" ]]; then
  has_ai_agent=true
  ai_image=$(docker inspect --format '{{.Config.Image}}' "$AI_AGENT_CONTAINER" 2>/dev/null || true)
  ai_running_id=$(docker inspect --format '{{.Image}}' "$AI_AGENT_CONTAINER" 2>/dev/null || true)
  ai_image="${ai_image:-${COMPOSE_PROJECT_NAME}-ai-agent:latest}"
  ai_repo=$(extract_image_repo "$ai_image")
  ai_latest="${ai_repo}:latest"
  ai_prev="${ai_repo}:prev"
  ai_snap_src="${ai_running_id:-$ai_image}"
  if docker image inspect "$ai_snap_src" >/dev/null 2>&1; then
    docker tag "$ai_snap_src" "$ai_prev"
    has_prev_ai=true
  fi
fi

built_rev=""
if [[ -r "$DEPLOY_DIR/.built-revision" ]]; then
  built_rev=$(tr -d '\r\n[:space:]' < "$DEPLOY_DIR/.built-revision")
fi
can_reuse_build=false
if [[ "$built_rev" == "$revision" ]] \
  && docker image inspect "$api_latest" >/dev/null 2>&1 \
  && docker image inspect "$web_latest" >/dev/null 2>&1 \
  && { [[ "$has_ai_agent" != true ]] || docker image inspect "$ai_latest" >/dev/null 2>&1; }; then
  can_reuse_build=true
fi

if [[ "$can_reuse_build" == true ]]; then
  log "Reusing already-built images for revision '$revision' (from earlier call-deferred run)"
else
  log "Starting build for revision '$revision' (project=$COMPOSE_PROJECT_NAME, web_port=$web_port)"
  if [[ "$has_ai_agent" == true ]]; then
    compose build api web ai-agent
  else
    compose build api web
  fi
  printf '%s\n' "$revision" > "$DEPLOY_DIR/.built-revision"
fi

# Gate 2: Re-check right before DB push & container swap in case a meeting started during the build.
if ! is_call_guard_forced; then
  wait_started=$(date +%s)
  while true; do
    set +e
    swap_guard_out=$(run_call_guard "$DEPLOY_QUIET_CONFIRM_SEC" 2>&1)
    swap_guard_rc=$?
    set -e
    if [[ $swap_guard_rc -eq 0 ]]; then
      log "Call guard confirmed no active calls (${swap_guard_out:-idle}); proceeding with container swap"
      break
    fi
    if [[ $swap_guard_rc -ne $DEFERRED_EXIT_CODE ]]; then
      log "Call guard exited with unexpected code $swap_guard_rc (${swap_guard_out:-error}); deferring fail-safe"
    fi
    now_sec=$(date +%s)
    elapsed=$(( now_sec - wait_started ))
    if (( elapsed >= DEPLOY_POST_BUILD_WAIT_MAX_SEC )); then
      log "Active calls still in progress after ${elapsed}s (${swap_guard_out:-busy}); deferring swap for revision '$revision' (images remain built)"
      exit "$DEFERRED_EXIT_CODE"
    fi
    log "Active calls detected before container swap (${swap_guard_out:-busy}); waiting ${DEPLOY_WAIT_POLL_SEC}s (${elapsed}/${DEPLOY_POST_BUILD_WAIT_MAX_SEC}s)..."
    sleep "$DEPLOY_WAIT_POLL_SEC"
  done
else
  log "WARNING: FORCE_DEPLOY_DURING_CALLS=true; bypassing active-call guard before container swap"
fi

log "Applying additive DB schema updates (db:push) before container swap"
set +e
db_push_out=$(compose run --rm --no-deps api sh -c 'pnpm --filter @lsm/api db:push < /dev/null' 2>&1)
db_push_rc=$?
set -e
printf '%s\n' "$db_push_out"
if [[ $db_push_rc -ne 0 ]] || echo "$db_push_out" | grep -qiE 'PostgresError|ECONNREFUSED|^[[:space:]]*error:|SQLSTATE|could not connect|FATAL:|duplicate key value|violates .* constraint|already exists'; then
  fail "DB schema push (db:push) failed (exit=$db_push_rc)"
fi

log "Recreating api container with APP_REVISION=$revision"
export APP_REVISION="$revision"
compose up -d --no-deps api

api_ready=false
for _ in $(seq 1 45); do
  health_status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$API_CONTAINER" 2>/dev/null || echo "missing")
  if [[ "$health_status" == "healthy" ]]; then
    health_json=$(docker exec "$API_CONTAINER" wget -qO- http://127.0.0.1:4000/health 2>/dev/null || true)
    env_rev=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$API_CONTAINER" 2>/dev/null | grep -Fx "APP_REVISION=${revision}" || true)
    if [[ "$health_json" == *'"status":"ok"'* ]] && [[ -n "$env_rev" ]]; then
      api_ready=true
      break
    fi
  fi
  sleep 2
done

if [[ "$api_ready" != true ]]; then
  log "API container failed health/revision check; dumping last 100 log lines"
  docker logs --tail 100 "$API_CONTAINER" >&2 || true
  if [[ "$has_prev_api" == true ]]; then
    log "Rolling back api image to $api_prev"
    docker tag "$api_prev" "$api_latest"
    prev_rev=""
    if [[ -r "$DEPLOY_DIR/.deployed-revision" ]]; then
      prev_rev=$(tr -d '\r\n[:space:]' < "$DEPLOY_DIR/.deployed-revision")
    fi
    APP_REVISION="$prev_rev" compose up -d --no-deps --no-build api || true
  fi
  fail "API failed to become healthy for revision '$revision'"
fi

log "Force-recreating web container so nginx resolves new api IP"
compose up -d --no-deps --force-recreate web

web_ready=false
for _ in $(seq 1 15); do
  if curl -fsS --max-time 5 "http://127.0.0.1:${web_port}/" >/dev/null 2>&1 \
    && curl -fsS --max-time 5 "http://127.0.0.1:${web_port}/api/v1/auth/providers" 2>/dev/null | grep -q '"local"'; then
    web_ready=true
    break
  fi
  sleep 2
done

if [[ "$web_ready" != true ]]; then
  log "Web container failed local proxy check; dumping last 50 log lines"
  docker logs --tail 50 "$WEB_CONTAINER" >&2 || true
  if [[ "$has_prev_web" == true ]]; then
    log "Rolling back web image to $web_prev"
    docker tag "$web_prev" "$web_latest"
    compose up -d --no-deps --no-build --force-recreate web || true
  fi
  fail "Web failed to pass local health/proxy check for revision '$revision'"
fi

if [[ "$has_ai_agent" == true ]]; then
  log "Recreating ai-agent (Plushkin Pool Supervisor) container"
  compose up -d --no-deps --force-recreate ai-agent
  ai_ready=false
  for _ in $(seq 1 20); do
    ai_health=$(docker exec "$AI_AGENT_CONTAINER" wget -qO- http://127.0.0.1:4150/health 2>/dev/null || true)
    if [[ "$ai_health" == *'"status":"ok"'* ]]; then
      ai_ready=true
      break
    fi
    sleep 2
  done
  if [[ "$ai_ready" != true ]]; then
    log "ai-agent failed health check; dumping last 60 log lines"
    docker logs --tail 60 "$AI_AGENT_CONTAINER" >&2 || true
    if [[ "$has_prev_ai" == true ]]; then
      log "Rolling back ai-agent image to $ai_prev"
      docker tag "$ai_prev" "$ai_latest"
      compose up -d --no-deps --no-build --force-recreate ai-agent || true
    fi
    fail "ai-agent failed health check for revision '$revision'"
  fi
  log "ai-agent (Plushkin) is healthy"
fi

if [[ -n "$HEALTHCHECK_URL" ]]; then
  ext_ready=false
  for _ in $(seq 1 5); do
    if curl -fsS --max-time 15 "$HEALTHCHECK_URL" >/dev/null 2>&1; then
      ext_ready=true
      break
    fi
    sleep 2
  done
  if [[ "$ext_ready" != true ]]; then
    fail "External healthcheck failed for $HEALTHCHECK_URL"
  fi
  log "External healthcheck passed: $HEALTHCHECK_URL"
fi

printf '%s\n' "$revision" > "$DEPLOY_DIR/.deployed-revision"
rm -f "$DEPLOY_DIR/.built-revision"

client_builder="$DEPLOY_DIR/infra/deploy/build-publish-clients.sh"
if [[ -x "$client_builder" ]]; then
  skip_client_build=false
  if ! is_call_guard_forced; then
    set +e
    cb_guard_out=$(run_call_guard 0 2>&1)
    cb_guard_rc=$?
    set -e
    if [[ $cb_guard_rc -eq $DEFERRED_EXIT_CODE ]]; then
      skip_client_build=true
      log "Skipping automatic desktop client build while active calls are in progress (${cb_guard_out:-busy})"
    fi
  fi
  if [[ "$skip_client_build" != true ]]; then
    log "Checking/building automatic client desktop releases..."
    if ! DEPLOY_DIR="$DEPLOY_DIR" \
      COMPOSE_PROJECT_NAME="$COMPOSE_PROJECT_NAME" \
      HEALTHCHECK_URL="$HEALTHCHECK_URL" \
      COMMIT_BUILD_NUMBER="${COMMIT_BUILD_NUMBER:-1}" \
      COMMIT_RELEASE_NOTES="${COMMIT_RELEASE_NOTES:-}" \
      AUTO_BUILD_CLIENT_RELEASES="$AUTO_BUILD_CLIENT_RELEASES" \
      FORCE_CLIENT_BUILD="$FORCE_CLIENT_BUILD" \
      "$client_builder"; then
      log "WARNING: client desktop build/publish failed; continuing with deployed api/web/ai-agent"
    fi
  fi
fi

keep_storage="${DOCKER_BUILD_CACHE_KEEP_STORAGE:-}"
if [[ -z "$keep_storage" ]]; then
  api_keep_gb=$(
    docker exec "$API_CONTAINER" wget -qO- http://127.0.0.1:4000/internal/deploy-settings 2>/dev/null \
      | sed -nE 's/.*"dockerBuildCacheKeepGb"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' \
      | head -n 1 || true
  )
  if [[ "$api_keep_gb" =~ ^[0-9]+$ ]] && (( api_keep_gb >= 1 && api_keep_gb <= 100 )); then
    keep_storage="${api_keep_gb}GB"
  else
    keep_storage="8GB"
  fi
fi
docker image prune -f >/dev/null 2>&1 || true
docker builder prune -f --keep-storage "$keep_storage" >/dev/null 2>&1 || true
log "Deployment succeeded for revision '$revision' (docker build cache keep=$keep_storage)"
