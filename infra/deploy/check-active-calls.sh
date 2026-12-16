#!/usr/bin/env bash
set -euo pipefail

# Checks whether any meetings, calls, recordings, lobbies, or AI-agent sessions are currently active.
# Exit codes:
#   0  - Safe to deploy (no active calls, or explicit --force)
#   75 - Active calls/sessions detected (or fail-safe probe error) -> defer deploy
#   2  - Invalid CLI usage

DEFERRED_EXIT_CODE=75
API_CONTAINER="${API_CONTAINER:-lsm-prod-api}"
AI_AGENT_CONTAINER="${AI_AGENT_CONTAINER:-lsm-prod-ai-agent}"
DEPLOY_READINESS_URL="${DEPLOY_READINESS_URL:-}"
AI_AGENT_HEALTH_URL="${AI_AGENT_HEALTH_URL:-}"
FORCE_DEPLOY_DURING_CALLS="${FORCE_DEPLOY_DURING_CALLS:-false}"
CONFIRM_QUIET_SEC=0
QUIET_OUTPUT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm-quiet)
      CONFIRM_QUIET_SEC="${2:?--confirm-quiet requires seconds}"
      shift 2
      ;;
    --force)
      FORCE_DEPLOY_DURING_CALLS=true
      shift
      ;;
    --quiet)
      QUIET_OUTPUT=true
      shift
      ;;
    -h|--help)
      echo "Usage: check-active-calls.sh [--confirm-quiet <sec>] [--force] [--quiet]"
      exit 0
      ;;
    *)
      echo "call-guard: unknown option '$1'" >&2
      exit 2
      ;;
  esac
done

[[ "$CONFIRM_QUIET_SEC" =~ ^[0-9]+$ ]] || {
  echo "call-guard: --confirm-quiet must be a non-negative integer" >&2
  exit 2
}

emit() {
  if [[ "$QUIET_OUTPUT" != true ]]; then
    echo "$*"
  fi
}

if [[ "$FORCE_DEPLOY_DURING_CALLS" == "true" || "$FORCE_DEPLOY_DURING_CALLS" == "1" ]]; then
  emit "forced bypass (FORCE_DEPLOY_DURING_CALLS=true)"
  exit 0
fi

# Parse API readiness JSON.
# Prints: "<safe:true|false|invalid>|<summary>"
parse_api_readiness() {
  local json="$1"
  if command -v node >/dev/null 2>&1; then
    node -e '
      try {
        const d = JSON.parse(process.argv[1]);
        if (typeof d?.safeToDeploy !== "boolean") {
          console.log("invalid|Malformed readiness payload");
          process.exit(0);
        }
        const summary = typeof d.summary === "string" && d.summary.trim()
          ? d.summary.trim()
          : (d.safeToDeploy ? "No active calls" : "Active calls in progress");
        console.log(`${d.safeToDeploy ? "true" : "false"}|${summary}`);
      } catch {
        console.log("invalid|Failed to parse readiness JSON");
      }
    ' "$json"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
try:
    d = json.loads(sys.argv[1])
    if not isinstance(d.get("safeToDeploy"), bool):
        print("invalid|Malformed readiness payload")
    else:
        safe = "true" if d["safeToDeploy"] else "false"
        summary = (d.get("summary") or "").strip() or ("No active calls" if d["safeToDeploy"] else "Active calls in progress")
        print(f"{safe}|{summary}")
except Exception:
    print("invalid|Failed to parse readiness JSON")
' "$json"
  else
    if echo "$json" | grep -q '"safeToDeploy"[[:space:]]*:[[:space:]]*true'; then
      echo "true|No active calls"
    elif echo "$json" | grep -q '"safeToDeploy"[[:space:]]*:[[:space:]]*false'; then
      echo "false|Active calls in progress"
    else
      echo "invalid|Failed to parse readiness JSON"
    fi
  fi
}

# Parse ai-agent /health JSON for activeSessions count.
# Prints integer >= 0 (or -1 if unparseable).
parse_ai_sessions() {
  local json="$1"
  if command -v node >/dev/null 2>&1; then
    node -e '
      try {
        const d = JSON.parse(process.argv[1]);
        const n = Number(d?.activeSessions);
        console.log(Number.isFinite(n) && n >= 0 ? Math.floor(n) : -1);
      } catch {
        console.log(-1);
      }
    ' "$json"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
try:
    d = json.loads(sys.argv[1])
    n = int(d.get("activeSessions", -1))
    print(n if n >= 0 else -1)
except Exception:
    print(-1)
' "$json"
  else
    local m
    m=$(echo "$json" | sed -nE 's/.*"activeSessions"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' | head -n 1)
    if [[ "$m" =~ ^[0-9]+$ ]]; then
      echo "$m"
    else
      echo "-1"
    fi
  fi
}

# Fetch URL via curl, returning "<http_code>\n<body>"
fetch_url_with_status() {
  local url="$1"
  local tmp_body
  tmp_body=$(mktemp)
  local code="000"
  code=$(curl -sS --max-time 8 -o "$tmp_body" -w '%{http_code}' "$url" 2>/dev/null || echo "000")
  printf '%s\n' "$code"
  cat "$tmp_body"
  rm -f "$tmp_body"
}

# Fetch internal URL from inside a Docker container using node (preferred) or wget.
# Prints "<http_code>\n<body>"
fetch_container_http() {
  local container="$1"
  local url="$2"
  docker exec "$container" node -e '
    const url = process.argv[1];
    fetch(url, { signal: AbortSignal.timeout(8000) })
      .then(async (res) => {
        const text = await res.text();
        process.stdout.write(`${res.status}\n${text}`);
      })
      .catch(() => {
        process.stdout.write("000\n");
      });
  ' "$url" 2>/dev/null || printf '000\n'
}

check_ai_agent_once() {
  local raw=""
  if [[ -n "$AI_AGENT_HEALTH_URL" ]]; then
    raw=$(fetch_url_with_status "$AI_AGENT_HEALTH_URL")
  else
    local ai_running=""
    ai_running=$(docker inspect -f '{{.State.Running}}' "$AI_AGENT_CONTAINER" 2>/dev/null || echo "false")
    if [[ "$ai_running" != "true" ]]; then
      return 0
    fi
    raw=$(fetch_container_http "$AI_AGENT_CONTAINER" "http://127.0.0.1:4150/health")
  fi

  local code="${raw%%$'\n'*}"
  local body=""
  if [[ "$raw" == *$'\n'* ]]; then
    body="${raw#*$'\n'}"
  fi

  if [[ "$code" == "200" ]]; then
    local active_sessions
    active_sessions=$(parse_ai_sessions "$body")
    if [[ "$active_sessions" =~ ^[0-9]+$ ]] && (( active_sessions > 0 )); then
      emit "${active_sessions} active AI agent session(s) in ai-agent container"
      return "$DEFERRED_EXIT_CODE"
    fi
  fi
  return 0
}

check_once() {
  local raw=""
  local api_health_status="healthy"

  if [[ -n "$DEPLOY_READINESS_URL" ]]; then
    raw=$(fetch_url_with_status "$DEPLOY_READINESS_URL")
  else
    local api_running=""
    api_running=$(docker inspect -f '{{.State.Running}}' "$API_CONTAINER" 2>/dev/null || echo "false")
    if [[ "$api_running" != "true" ]]; then
      check_ai_agent_once || return $?
      emit "API container is not running; no live calls detected"
      return 0
    fi
    api_health_status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$API_CONTAINER" 2>/dev/null || echo "none")
    raw=$(fetch_container_http "$API_CONTAINER" "http://127.0.0.1:4000/internal/deploy-readiness")
  fi

  local code="${raw%%$'\n'*}"
  local body=""
  if [[ "$raw" == *$'\n'* ]]; then
    body="${raw#*$'\n'}"
  fi

  if [[ "$code" == "200" ]]; then
    local parsed safe summary
    parsed=$(parse_api_readiness "$body")
    safe="${parsed%%|*}"
    summary="${parsed#*|}"
    if [[ "$safe" == "true" ]]; then
      check_ai_agent_once || return $?
      emit "$summary"
      return 0
    fi
    emit "$summary"
    return "$DEFERRED_EXIT_CODE"
  fi

  if [[ "$code" == "404" ]]; then
    # Initial upgrade from an older API image that predates /internal/deploy-readiness.
    check_ai_agent_once || return $?
    emit "Legacy API without /internal/deploy-readiness (ai-agent idle); allowing initial rollout"
    return 0
  fi

  # If the API container is already unhealthy, do not block recovery deployments.
  if [[ -z "$DEPLOY_READINESS_URL" && "$api_health_status" == "unhealthy" ]]; then
    check_ai_agent_once || return $?
    emit "API container is unhealthy (HTTP $code); allowing recovery rollout"
    return 0
  fi

  emit "API deploy-readiness probe failed (HTTP $code); deferring fail-safe"
  return "$DEFERRED_EXIT_CODE"
}

check_once || exit $?

if (( CONFIRM_QUIET_SEC > 0 )); then
  sleep "$CONFIRM_QUIET_SEC"
  check_once || exit $?
fi

exit 0
