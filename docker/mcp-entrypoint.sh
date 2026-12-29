#!/bin/sh
# Start storyboard-mcp over HTTP for containers (e.g. TrueNAS Custom App).
# STORY_REPO wins; otherwise STORY names a folder under /stories.
# STORY_MCP_TOKEN, STORY_MCP_REVIEW_TOKEN, NOTES_ONLY and the AUTO_* settings are read from the environment by the server.
set -eu

fail() {
  echo "storyboard-mcp: $1" >&2
  exit 1
}

if [ -n "${STORY_REPO:-}" ]; then
  repo="$STORY_REPO"
elif [ -n "${STORY:-}" ]; then
  case "$STORY" in
    */* | . | ..) fail "STORY must be a single folder name under /stories, got '$STORY'" ;;
  esac
  repo="/stories/$STORY"
else
  fail "set STORY (a folder name under /stories) or STORY_REPO"
fi

[ -d "$repo" ] || fail "story folder does not exist: $repo"
[ -n "${STORY_MCP_TOKEN:-}" ] || fail "STORY_MCP_TOKEN is required for HTTP; refusing to start without a bearer token"

# The story clone's credential.helper points at the NAS host path; inside the container the mount is /stories.
if [ -z "${GIT_CREDENTIALS_FILE:-}" ] && [ -f /stories/.git-credentials ]; then
  export GIT_CREDENTIALS_FILE=/stories/.git-credentials
fi

if [ "${READONLY:-}" = "1" ]; then
  set -- --readonly
elif [ "${NOTES_ONLY:-}" = "1" ]; then
  set -- --notes-only
else
  set --
fi

exec node /app/dist/cli.js --repo "$repo" --transport http \
  --host "${HOST:-0.0.0.0}" --port "${PORT:-3847}" "$@"
