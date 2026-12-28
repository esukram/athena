#!/usr/bin/env bash
# Starts the production image and checks that it really works: the server comes
# up, the database answers, the web app is served, and it shuts down cleanly.
#
# Usage: scripts/docker-smoke-test.sh <image>
set -euo pipefail

image=${1:?usage: $0 <image>}
container=$(docker run --detach --publish 127.0.0.1::4000 "$image")

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    echo '--- container logs ---' >&2
    docker logs "$container" >&2 || true
  fi
  docker rm --force --volumes "$container" >/dev/null
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# Prints the content type of a URL, and fails unless it answers with a 2xx.
content_type() {
  curl --silent --show-error --fail --max-time 5 --output /dev/null \
    --write-out '%{content_type}' "$1"
}

# Empty when the container has already exited; the wait below reports that.
address=$(docker port "$container" 4000 2>/dev/null || true)
url="http://$address"

ready=false
for _ in $(seq 60); do
  if curl --silent --fail --max-time 2 --output /dev/null "$url/"; then
    ready=true
    break
  fi
  [ "$(docker inspect --format '{{.State.Running}}' "$container")" = true ] ||
    fail 'the container exited during startup'
  sleep 0.5
done
[ "$ready" = true ] || fail 'the server did not answer within 30 seconds'
echo 'ok: server is up'

lectures=$(curl --silent --show-error --fail --max-time 5 \
  "$url/api/trpc/lectures.getLectures") || fail 'the database query failed'
[[ $lectures == '{"result":'* ]] || fail "unexpected API response: $lectures"
echo 'ok: API reads the database'

# Without an OpenAI key the app runs as before, and the log says why Explorer
# is missing.
explorer=$(curl --silent --show-error --fail --max-time 5 \
  "$url/api/trpc/explorer.getStatus") || fail 'the Explorer status failed'
[[ $explorer == '{"result":{"data":"off"}}' ]] ||
  fail "Explorer is not off without a key: $explorer"
[[ $(docker logs "$container" 2>&1) == *'Explorer is off: no OpenAI API key'* ]] ||
  fail 'the log does not say why Explorer is off'
echo 'ok: Explorer is off without a key'

# Check the content type too: a server that answers unknown paths with
# index.html would return a 200 for a missing bundle.
script=$(curl --silent --show-error --fail --max-time 5 "$url/" |
  grep --only-matching --extended-regexp 'assets/[^"]+\.js' | head -n 1) ||
  fail 'index.html does not reference a script'
type=$(content_type "$url/$script") || fail "/$script is not served"
[[ $type == *javascript* ]] || fail "/$script is served as '$type'"
echo 'ok: web app is served'

status=$(curl --silent --show-error --max-time 5 --output /dev/null \
  --write-out '%{http_code}' "$url/assets/missing.js")
[ "$status" = 404 ] || fail "a missing asset returns $status instead of 404"
echo 'ok: missing assets return 404'

docker stop "$container" >/dev/null
exit_code=$(docker inspect --format '{{.State.ExitCode}}' "$container")
[ "$exit_code" = 0 ] || fail "the server exited with code $exit_code on SIGTERM"
echo 'ok: server shuts down cleanly'
