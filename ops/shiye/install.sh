#!/usr/bin/env bash
# Run as root, from a directory containing deploy.py and deploy-entry.
set -euo pipefail
[[ $(id -u) == 0 ]] || { echo 'Run as root' >&2; exit 1; }
cd -- "$(dirname -- "$0")"
if ! id shiye-deploy >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /home/shiye-deploy --shell /bin/sh shiye-deploy
fi
install -o root -g root -m 755 deploy.py /usr/local/sbin/shiye-deploy
install -o root -g root -m 755 deploy-entry /usr/local/bin/shiye-deploy-entry
install -d -o root -g root -m 755 /home/shiye-deploy /home/shiye-deploy/.ssh
sudoers_tmp=$(mktemp)
trap 'rm -f "$sudoers_tmp"' EXIT
printf '%s\n' 'shiye-deploy ALL=(root) NOPASSWD: /usr/local/sbin/shiye-deploy *' > "$sudoers_tmp"
visudo -cf "$sudoers_tmp"
install -o root -g root -m 440 "$sudoers_tmp" /etc/sudoers.d/shiye-deploy
