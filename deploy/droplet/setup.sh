#!/usr/bin/env bash
# Spec 060 §6 and §7: one-time setup of the DigitalOcean droplet (Ubuntu 24.04 LTS) for the API, with the safety nets.
# Safe to run again: every step checks first.
#
#   scp deploy/droplet/setup.sh deploy/droplet/Caddyfile.example root@<droplet>:/root/
#   ssh root@<droplet> "API_HOST=api.<domain> CI_PUBLIC_KEY='ssh-ed25519 AAAA… ibd-deploy' bash /root/setup.sh"
#
# What it does:
#   1. 2 GB swap file, swappiness 10 (safety net 1)
#   2. Docker Engine from Docker's apt repository, with log files capped for every container (safety net 4)
#   3. Caddy from Caddy's apt repository, with /etc/caddy/Caddyfile written from Caddyfile.example for API_HOST
#   4. Firewall: SSH, 80 and 443 only. Port 5000 stays closed (Docker publishes it on 127.0.0.1 only)
#   5. User `deploy` (docker group) with root's SSH keys plus the GitHub Actions key; password SSH logins off
#   6. /etc/ibd with an empty backend.env to fill in, and deploy.env with the API memory cap (safety net 2)
#   7. The DigitalOcean metrics agent, needed for the memory and disk alerts (safety net 5, set in the control panel)
# Not done here, on purpose: the Node heap limit (spec 060 §7, item 3, proposed and still to be discussed).
set -euo pipefail

[ "$(id -u)" = "0" ] || { echo "Run as root." >&2; exit 1; }
: "${API_HOST:?Set API_HOST, e.g. API_HOST=api.example.com}"
: "${CI_PUBLIC_KEY:?Set CI_PUBLIC_KEY to the public half of the GitHub Actions deploy key}"
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -r "$HERE/Caddyfile.example" ] || { echo "Copy Caddyfile.example next to this script first." >&2; exit 1; }
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || { echo "This script is for Ubuntu (found ${ID:-unknown})." >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
step() { printf '\n== %s\n' "$*"; }

step "1. Swap file"
if [ "$(swapon --noheadings | wc -l)" -eq 0 ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
# Use swap only under pressure; the API container itself is not allowed to swap (deploy.sh).
printf 'vm.swappiness=10\nvm.vfs_cache_pressure=50\n' > /etc/sysctl.d/99-ibd.conf
sysctl -q --system
swapon --show

step "2. Docker Engine"
apt-get update -q
apt-get install -yq ca-certificates curl gnupg ufw unattended-upgrades >/dev/null
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/docker.sources <<SRC
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
SRC
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin >/dev/null
fi
# Cap log files for every container, so no container can fill the disk with logs.
mkdir -p /etc/docker
if [ ! -f /etc/docker/daemon.json ]; then
  printf '{\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "5" }\n}\n' > /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker >/dev/null
docker version --format 'Docker {{.Server.Version}}'

step "3. Caddy"
if ! command -v caddy >/dev/null; then
  apt-get install -yq debian-keyring debian-archive-keyring apt-transport-https >/dev/null
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -yq caddy >/dev/null
fi
mkdir -p /var/log/caddy
chown caddy:caddy /var/log/caddy
sed "s/^api\.example\.com {/${API_HOST} {/" "$HERE/Caddyfile.example" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl reload caddy || systemctl restart caddy
echo "Caddy serves https://${API_HOST} (the DNS A record must point here for the certificate)"

step "4. Firewall"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
ufw status | sed -n 1,12p

step "5. deploy user and SSH"
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos "" deploy >/dev/null
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
{
  [ -r /root/.ssh/authorized_keys ] && cat /root/.ssh/authorized_keys
  echo "$CI_PUBLIC_KEY"
} | awk 'NF && !seen[$0]++' > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
# Keys only. Root keeps key login, so the person who created the droplet cannot be locked out by this script.
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/10-ibd.conf
sshd -t
systemctl reload ssh

step "6. /etc/ibd"
install -d -m 750 -o deploy -g deploy /etc/ibd
if [ ! -f /etc/ibd/backend.env ]; then
  install -m 600 -o deploy -g deploy /dev/null /etc/ibd/backend.env
  echo "Fill /etc/ibd/backend.env with the production environment before the first deploy."
fi
if [ ! -f /etc/ibd/deploy.env ]; then
  printf '%s\n' \
    '# Settings for deploy.sh (spec 060 §7).' \
    '# The API container may use at most this much memory; above it Docker restarts only the API.' \
    'API_MEMORY_LIMIT=1200m' > /etc/ibd/deploy.env
  chown deploy:deploy /etc/ibd/deploy.env
  chmod 600 /etc/ibd/deploy.env
fi

step "7. DigitalOcean metrics agent"
if ! systemctl is-active --quiet do-agent; then
  curl -sSL https://repos.insights.digitalocean.com/install.sh | bash >/dev/null
fi
systemctl is-active do-agent

step "Done"
free -m
echo "Next: fill /etc/ibd/backend.env, add the memory and disk alerts in the control panel (spec 060 §7), then run the"
echo "\"Deploy to droplet\" workflow."
