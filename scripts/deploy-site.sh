#!/usr/bin/env bash
set -euo pipefail
operation=${1:-publish}
release=${2:-}
: "${SHIYE_SSH_HOST:?Missing production host}"
: "${SHIYE_SSH_KEY:?Missing production deploy key}"
: "${SHIYE_SSH_KNOWN_HOSTS:?Missing pinned SSH host key}"
if [[ ! "$SHIYE_SSH_HOST" =~ ^[a-zA-Z0-9.-]+$ ]]; then
  echo 'Invalid SSH host' >&2; exit 1
fi
if [[ "$operation" == publish ]]; then
  : "${GITHUB_SHA:?Missing commit}"
  : "${GITHUB_RUN_ID:?Missing run ID}"
  : "${GITHUB_RUN_ATTEMPT:?Missing attempt}"
  release="$(date -u +%Y%m%dT%H%M%SZ)-${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
elif [[ "$operation" != rollback ]]; then
  echo 'Only publish or rollback is supported' >&2; exit 1
fi
if [[ ! "$release" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{40}-[0-9]+-[0-9]+$ ]]; then
  echo 'Invalid release ID' >&2; exit 1
fi
umask 077
ssh_dir=$(mktemp -d)
trap 'rm -rf "$ssh_dir"' EXIT
printf '%s\n' "$SHIYE_SSH_KEY" > "$ssh_dir/key"
printf '%s\n' "$SHIYE_SSH_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
unset SHIYE_SSH_KEY
ssh_options=(-i "$ssh_dir/key" -o IdentitiesOnly=yes -o BatchMode=yes
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$ssh_dir/known_hosts"
  -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
if [[ "$operation" == publish ]]; then
  ssh "${ssh_options[@]}" "shiye-deploy@$SHIYE_SSH_HOST" "publish $release" < artifacts/shiye-deploy.tar
else
  ssh "${ssh_options[@]}" "shiye-deploy@$SHIYE_SSH_HOST" "rollback $release" < /dev/null
fi
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf 'Published https://shiye.app/\n\nRelease: `%s`\n\nOperation: %s\n' "$release" "$operation" >> "$GITHUB_STEP_SUMMARY"
fi
