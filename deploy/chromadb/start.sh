#!/bin/sh
set -eu

TOKEN="${CHROMA_AUTH_TOKEN:-${CHROMA_SERVER_AUTHN_CREDENTIALS:-${CHROMA_API_KEY:-}}}"
if [ -z "$TOKEN" ]; then
  echo "ERROR: Missing auth secret. Set CHROMA_AUTH_TOKEN (or CHROMA_SERVER_AUTHN_CREDENTIALS) in Railway service variables." >&2
  exit 1
fi

export CHROMA_AUTH_TOKEN="$TOKEN"
export IS_PERSISTENT="TRUE"
export PERSIST_DIRECTORY="${PERSIST_DIRECTORY:-/data}"
export ANONYMIZED_TELEMETRY="${ANONYMIZED_TELEMETRY:-FALSE}"
export PORT="${PORT:-8000}"

mkdir -p "$PERSIST_DIRECTORY"

echo "Starting ChromaDB server on 127.0.0.1:8001 (persistence path: $PERSIST_DIRECTORY)..."
if command -v chroma >/dev/null 2>&1; then
  chroma run --host 127.0.0.1 --port 8001 --path "$PERSIST_DIRECTORY" &
else
  /docker_entrypoint.sh --host 127.0.0.1 --port 8001 &
fi
CHROMA_PID=$!

# Wait for local ChromaDB /api/v2/heartbeat before opening external ingress
if command -v curl >/dev/null 2>&1; then
  PROBE_MODE="curl"
elif command -v python3 >/dev/null 2>&1; then
  PROBE_MODE="python3"
else
  echo "ERROR: Neither curl nor python3 is installed to check ChromaDB readiness." >&2
  kill "$CHROMA_PID" 2>/dev/null || true
  exit 1
fi

READY=0
i=0
while [ "$i" -lt 45 ]; do
  if ! kill -0 "$CHROMA_PID" 2>/dev/null; then
    echo "ERROR: ChromaDB process exited during startup." >&2
    exit 1
  fi
  if [ "$PROBE_MODE" = "curl" ]; then
    if curl -fsS --max-time 2 http://127.0.0.1:8001/api/v2/heartbeat >/dev/null 2>&1; then
      READY=1
      break
    fi
  else
    if python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/api/v2/heartbeat', timeout=2)" >/dev/null 2>&1; then
      READY=1
      break
    fi
  fi
  i=$((i + 1))
  sleep 1
done

if [ "$READY" -ne 1 ]; then
  echo "ERROR: Timed out waiting for internal ChromaDB server on 127.0.0.1:8001." >&2
  kill "$CHROMA_PID" 2>/dev/null || true
  exit 1
fi

echo "ChromaDB ready. Starting Caddy auth proxy on 0.0.0.0:$PORT..."
caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
CADDY_PID=$!

trap 'kill -TERM "$CHROMA_PID" "$CADDY_PID" 2>/dev/null || true' INT TERM

# Exit container if either process terminates so Railway restarts cleanly
while kill -0 "$CHROMA_PID" 2>/dev/null && kill -0 "$CADDY_PID" 2>/dev/null; do
  sleep 2
done

kill "$CHROMA_PID" "$CADDY_PID" 2>/dev/null || true
wait "$CHROMA_PID" 2>/dev/null || true
wait "$CADDY_PID" 2>/dev/null || true
exit 1
