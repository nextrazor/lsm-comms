#!/usr/bin/env bash
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/opt/lsm-comms}"
COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-lsm-comms}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-}"
COMMIT_BUILD_NUMBER="${COMMIT_BUILD_NUMBER:-1}"
COMMIT_RELEASE_NOTES="${COMMIT_RELEASE_NOTES:-}"
AUTO_BUILD_CLIENT_RELEASES="${AUTO_BUILD_CLIENT_RELEASES:-}"
FORCE_CLIENT_BUILD="${FORCE_CLIENT_BUILD:-false}"

log() {
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] client-build: $*"
}

fail() {
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] client-build ERROR: $*" >&2
  exit 1
}

read_dotenv_var() {
  local key="$1"
  local env_file="$DEPLOY_DIR/.env"
  [[ -r "$env_file" ]] || return 0
  awk -v k="$key" '
    /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
    {
      line = $0
      sub(/^[[:space:]]*export[[:space:]]+/, "", line)
      idx = index(line, "=")
      if (idx == 0) next
      name = substr(line, 1, idx - 1)
      gsub(/[[:space:]]/, "", name)
      if (name == k) {
        val = substr(line, idx + 1)
        sub(/\r$/, "", val)
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", val)
        if ((substr(val, 1, 1) == "\"" && substr(val, length(val), 1) == "\"") ||
            (substr(val, 1, 1) == "'"'"'" && substr(val, length(val), 1) == "'"'"'")) {
          val = substr(val, 2, length(val) - 2)
        }
        print val
        exit
      }
    }
  ' "$env_file"
}

extract_origin() {
  local raw="${1%/}"
  local origin_re='^https?://[^/]+'
  if [[ "$raw" =~ $origin_re ]]; then
    printf '%s\n' "$raw" | sed -E 's#^(https?://[^/]+).*#\1#'
  fi
}

sha256_cmd() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$@"
  else
    shasum -a 256 "$@"
  fi
}

read_desktop_version() {
  local pkg_file="$1"
  if command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("node:fs");
      const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (!pkg.version) process.exit(1);
      console.log(String(pkg.version));
    ' "$pkg_file"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    ver = json.load(fh).get("version", "")
if not ver:
    sys.exit(1)
print(ver)
' "$pkg_file"
  else
    awk -F'"' '/^[[:space:]]*"version"[[:space:]]*:/ { print $4; exit }' "$pkg_file"
  fi
}

has_matching_win_releases() {
  local json="$1"
  local expected_ver="$2"
  if command -v node >/dev/null 2>&1; then
    node -e '
      try {
        const data = JSON.parse(process.argv[1]);
        const ver = process.argv[2];
        const list = Array.isArray(data.releases) ? data.releases : [];
        const hasX64 = list.some((r) => r && r.platform === "desktop_win_x64" && r.version === ver);
        const hasPortable = list.some((r) => r && r.platform === "desktop_win_portable" && r.version === ver);
        process.exit(hasX64 && hasPortable ? 0 : 1);
      } catch {
        process.exit(1);
      }
    ' "$json" "$expected_ver"
    return $?
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
try:
    data = json.loads(sys.argv[1])
except Exception:
    sys.exit(1)
ver = sys.argv[2]
releases = data.get("releases") or []
has_x64 = any(isinstance(r, dict) and r.get("platform") == "desktop_win_x64" and r.get("version") == ver for r in releases)
has_port = any(isinstance(r, dict) and r.get("platform") == "desktop_win_portable" and r.get("version") == ver for r in releases)
sys.exit(0 if (has_x64 and has_port) else 1)
' "$json" "$expected_ver"
    return $?
  else
    local escaped_ver flat_json
    escaped_ver=$(printf '%s' "$expected_ver" | sed -E 's/[.[\*^$()+?{|\\]/\\&/g')
    flat_json=$(printf '%s' "$json" | tr '\n' ' ')
    printf '%s' "$flat_json" | grep -qE "\"platform\"[[:space:]]*:[[:space:]]*\"desktop_win_x64\"[^}]*\"version\"[[:space:]]*:[[:space:]]*\"${escaped_ver}\"" \
      && printf '%s' "$flat_json" | grep -qE "\"platform\"[[:space:]]*:[[:space:]]*\"desktop_win_portable\"[^}]*\"version\"[[:space:]]*:[[:space:]]*\"${escaped_ver}\""
    return $?
  fi
}

compute_source_hash() {
  local target_url="$1"
  (
    cd "$DEPLOY_DIR"
    printf 'target_server_url=%s\n' "$target_url"
    for f in \
      Dockerfile.desktop-builder \
      Dockerfile.desktop-builder.dockerignore \
      package.json \
      pnpm-lock.yaml \
      pnpm-workspace.yaml \
      tsconfig.base.json; do
      if [[ -f "$f" ]]; then
        sha256_cmd "$f"
      fi
    done
    if [[ -d packages/shared ]]; then
      find packages/shared \
        \( -name node_modules -o -name dist -o -name tests \) -prune -o \
        -type f -print | LC_ALL=C sort | while IFS= read -r rel; do
          [[ -n "$rel" ]] && sha256_cmd "$rel"
        done
    fi
    if [[ -d apps/desktop ]]; then
      find apps/desktop \
        \( -name node_modules -o -name release -o -name dist-electron -o -name tests \) -prune -o \
        -type f -print | LC_ALL=C sort | while IFS= read -r rel; do
          [[ -n "$rel" ]] && sha256_cmd "$rel"
        done
    fi
  ) | sha256_cmd | awk '{print $1}'
}

main() {
  test -d "$DEPLOY_DIR" || fail "DEPLOY_DIR '$DEPLOY_DIR' does not exist"

  if [[ -z "$AUTO_BUILD_CLIENT_RELEASES" ]]; then
    AUTO_BUILD_CLIENT_RELEASES=$(read_dotenv_var "AUTO_BUILD_CLIENT_RELEASES")
  fi
  AUTO_BUILD_CLIENT_RELEASES="${AUTO_BUILD_CLIENT_RELEASES:-true}"

  if [[ "$AUTO_BUILD_CLIENT_RELEASES" != "true" ]]; then
    log "AUTO_BUILD_CLIENT_RELEASES!=true, skipping client builds"
    exit 0
  fi

  test -r "$DEPLOY_DIR/.env" || fail "$DEPLOY_DIR/.env is missing or unreadable"
  test -r "$DEPLOY_DIR/docker-compose.prod.yml" || fail "$DEPLOY_DIR/docker-compose.prod.yml is missing"
  test -r "$DEPLOY_DIR/Dockerfile.desktop-builder" || fail "$DEPLOY_DIR/Dockerfile.desktop-builder is missing"
  test -r "$DEPLOY_DIR/apps/desktop/package.json" || fail "$DEPLOY_DIR/apps/desktop/package.json is missing"

  if ! [[ "$COMMIT_BUILD_NUMBER" =~ ^[0-9]+$ ]] || (( COMMIT_BUILD_NUMBER < 1 )); then
    COMMIT_BUILD_NUMBER=1
  fi

  local web_port
  web_port=$(read_dotenv_var "LSM_WEB_BIND_PORT")
  web_port="${web_port:-8080}"
  [[ "$web_port" =~ ^[0-9]+$ ]] || fail "Invalid LSM_WEB_BIND_PORT in .env: '$web_port'"

  local target_server_url=""
  if [[ -n "$HEALTHCHECK_URL" ]]; then
    target_server_url=$(extract_origin "$HEALTHCHECK_URL")
  fi
  if [[ -z "$target_server_url" ]]; then
    local env_web_url
    env_web_url=$(read_dotenv_var "WEB_URL")
    if [[ -n "$env_web_url" ]]; then
      target_server_url=$(extract_origin "$env_web_url")
    fi
  fi

  local url_re='^https?://[^/]+$'
  if [[ -z "$target_server_url" ]] || ! [[ "$target_server_url" =~ $url_re ]]; then
    fail "Could not resolve valid http(s) target server URL from HEALTHCHECK_URL or WEB_URL"
  fi

  local desktop_version
  desktop_version=$(read_desktop_version "$DEPLOY_DIR/apps/desktop/package.json")
  [[ -n "$desktop_version" ]] || fail "Failed to read version from $DEPLOY_DIR/apps/desktop/package.json"

  local source_hash
  source_hash=$(compute_source_hash "$target_server_url")
  [[ -n "$source_hash" ]] || fail "Failed to compute desktop source hash"

  local hash_file="$DEPLOY_DIR/.last-desktop-build-hash"
  local prev_hash=""
  if [[ -r "$hash_file" ]]; then
    prev_hash=$(tr -d '\r\n[:space:]' < "$hash_file")
  fi

  if [[ "$FORCE_CLIENT_BUILD" != "true" ]] && [[ -n "$prev_hash" ]] && [[ "$prev_hash" == "$source_hash" ]]; then
    local latest_json
    latest_json=$(curl -fsS --max-time 5 "http://127.0.0.1:${web_port}/api/v1/updates/latest?channel=stable" 2>/dev/null || true)
    if [[ -n "$latest_json" ]] && has_matching_win_releases "$latest_json" "$desktop_version"; then
      log "Desktop sources unchanged (${source_hash:0:12}) and Windows releases for v${desktop_version} already exist; skipping build"
      exit 0
    fi
    log "Desktop source hash matched (${source_hash:0:12}), but active Windows releases for v${desktop_version} are missing; rebuilding"
  fi

  mkdir -p "$DEPLOY_DIR/.client-releases-tmp"
  tmp_out=$(mktemp -d "$DEPLOY_DIR/.client-releases-tmp/win.XXXXXX")
  chmod 0755 "$tmp_out"
  cleanup() {
    rm -rf "$tmp_out"
    rmdir "$DEPLOY_DIR/.client-releases-tmp" 2>/dev/null || true
  }
  trap cleanup EXIT

  local builder_image="${COMPOSE_PROJECT_NAME}-desktop-builder:latest"
  log "Building desktop builder image ($builder_image)"
  DOCKER_BUILDKIT=1 docker build \
    -f "$DEPLOY_DIR/Dockerfile.desktop-builder" \
    -t "$builder_image" \
    "$DEPLOY_DIR"

  local build_cpus="${DESKTOP_BUILD_CPUS:-}"
  if [[ -z "$build_cpus" ]]; then
    local api_container="${API_CONTAINER:-lsm-prod-api}"
    local api_cpus
    api_cpus=$(
      docker exec "$api_container" wget -qO- http://127.0.0.1:4000/internal/deploy-settings 2>/dev/null \
        | sed -nE 's/.*"autoDeployBuildMaxCpus"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' \
        | head -n 1 || true
    )
    if [[ "$api_cpus" =~ ^[0-9]+$ ]] && (( api_cpus >= 1 && api_cpus <= 16 )); then
      build_cpus="$api_cpus"
    else
      build_cpus="2"
    fi
  fi
  local build_memory="${DESKTOP_BUILD_MEMORY:-4g}"
  log "Building Windows desktop installers (v${desktop_version}, server=${target_server_url}, build=${COMMIT_BUILD_NUMBER}, cpus=${build_cpus}, mem=${build_memory})"
  docker run --rm \
    --cpus "${build_cpus}" \
    --cpu-shares 256 \
    --memory "${build_memory}" \
    -v "${COMPOSE_PROJECT_NAME}_desktop_builder_cache:/cache" \
    -v "${tmp_out}:/out" \
    -e "LSM_DEFAULT_SERVER_URL=${target_server_url}" \
    -e "LSM_DESKTOP_BUILD_NUMBER=${COMMIT_BUILD_NUMBER}" \
    "$builder_image" \
    "mkdir -p /out && pnpm --filter @lsm/desktop run build:main && pnpm --filter @lsm/desktop exec electron-builder --win --x64 --config electron-builder.yml && node apps/desktop/scripts/copy-releases.mjs && cp -f dist/releases/*.exe /out/ && chmod 0644 /out/*.exe"

  shopt -s nullglob
  local -a built_exes=("$tmp_out"/*.exe)
  shopt -u nullglob
  if (( ${#built_exes[@]} == 0 )); then
    fail "Desktop builder produced no .exe artifacts in $tmp_out"
  fi

  local -a compose_args=(
    --project-name "$COMPOSE_PROJECT_NAME"
    --project-directory "$DEPLOY_DIR"
    --env-file "$DEPLOY_DIR/.env"
    -f "$DEPLOY_DIR/docker-compose.prod.yml"
  )
  if [[ -f "$DEPLOY_DIR/docker-compose.override.yml" ]]; then
    compose_args+=(-f "$DEPLOY_DIR/docker-compose.override.yml")
  fi

  log "Publishing ${#built_exes[@]} Windows installer(s) to http://api:4000 (channel=stable, build=${COMMIT_BUILD_NUMBER})"
  docker compose "${compose_args[@]}" \
    run --rm --no-deps -v "${tmp_out}:/releases:ro" api \
    node apps/api/dist/scripts/publish-local-releases.js \
    --api-url http://api:4000 \
    --dir /releases \
    --channel stable \
    --build "$COMMIT_BUILD_NUMBER" \
    --notes "$COMMIT_RELEASE_NOTES"

  printf '%s\n' "$source_hash" > "$hash_file"
  log "Windows desktop installers built and published successfully (hash=${source_hash:0:12})"
}

main "$@"
