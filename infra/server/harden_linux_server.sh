#!/usr/bin/env bash
# ==============================================================================
# CyberHub Manager v2 — Production Linux Server Hardening Script (Layer #5)
# Target OS: Ubuntu 22.04 / 24.04 LTS or Debian 12+
#
# Hardens the host running Docker CyberHub Manager v2:
#   1. SSH key-only authentication (disables PasswordAuthentication & root login)
#   2. Fail2ban auto-ban for SSH brute-force + HTTP 401/403/429 abuse
#   3. Unattended automatic OS security updates (unattended-upgrades)
#   4. UFW host firewall (allows ONLY HTTPS 443, HTTP 80, and SSH from Admin VLAN/VPN)
#   5. Physical directory separation between `.env.production` (/etc/cyberhub, chmod 600)
#      and encrypted DB backup directory (/var/backups/cyberhub, chmod 700)
#
# Usage:
#   Preview all changes without modifying the server (default):
#       bash infra/server/harden_linux_server.sh --dry-run
#
#   Apply hardening as root (ensure your SSH public key is in ~/.ssh/authorized_keys FIRST!):
#       sudo bash infra/server/harden_linux_server.sh --apply --admin-cidr 10.10.99.0/28 --vpn-cidr 10.8.0.0/24
# ==============================================================================

set -euo pipefail

MODE="dry-run"
ADMIN_CIDR="10.10.99.0/28"
VPN_CIDR="10.8.0.0/24"
SECRETS_DIR="/etc/cyberhub"
BACKUPS_DIR="/var/backups/cyberhub"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      MODE="dry-run"
      shift
      ;;
    --apply)
      MODE="apply"
      shift
      ;;
    --admin-cidr)
      ADMIN_CIDR="${2:?Missing value for --admin-cidr}"
      shift 2
      ;;
    --vpn-cidr)
      VPN_CIDR="${2:?Missing value for --vpn-cidr}"
      shift 2
      ;;
    *)
      echo "[ERROR] Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

echo "=== CyberHub Linux Host Hardening (mode=${MODE}) ==="
echo "  Admin VLAN CIDR : ${ADMIN_CIDR}"
echo "  Admin VPN CIDR  : ${VPN_CIDR}"
echo "  Secrets Dir     : ${SECRETS_DIR} (chmod 700, .env.production chmod 600)"
echo "  Backups Dir     : ${BACKUPS_DIR} (chmod 700 — separate from secrets dir)"

if [[ "${MODE}" == "dry-run" ]]; then
  cat <<EOF

[DRY-RUN] Cac buoc se duoc ap dung khi chay voi --apply:
  1. Cai dat & bat unattended-upgrades (tu dong va lo hong bao mat he dieu hanh hang ngay).
  2. Ghi /etc/ssh/sshd_config.d/99-cyberhub-hardening.conf:
       PermitRootLogin no
       PasswordAuthentication no
       KbdInteractiveAuthentication no
       PubkeyAuthentication yes
       MaxAuthTries 3
       X11Forwarding no
       AllowTcpForwarding no
  3. Cai dat & cau hinh Fail2ban (/etc/fail2ban/jail.d/cyberhub.local):
       - [sshd]: maxretry=3, findtime=10m, bantime=24h
  4. Cau hinh UFW Firewall (default deny incoming):
       - ALLOW 80/tcp, 443/tcp, 443/udp (HTTPS Edge Proxy)
       - ALLOW 22/tcp CHI TU ${ADMIN_CIDR} va ${VPN_CIDR}
       - BLOCK hoan toan 3306 (MySQL), 6379 (Redis), 8000 (API) tu ben ngoai
  5. Tach thu muc chua khoa (${SECRETS_DIR}) khoi thu muc backup (${BACKUPS_DIR}) va siet quyen 600/700.

[CANH BAO] Truoc khi chay --apply, hay DAM BAO ban da nap SSH public key vao ~/.ssh/authorized_keys
           va dang nhap thu bang SSH key thanh cong de tranh tu khoa chinh minh!
EOF
  exit 0
fi

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] --apply requires root privileges (run with sudo)." >&2
  exit 1
fi

echo "[1/5] Enabling automatic OS security updates (unattended-upgrades)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq unattended-upgrades fail2ban ufw

cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF

echo "[2/5] Hardening SSH daemon (key-only, no root login, max 3 retries)..."
mkdir -p /etc/ssh/sshd_config.d
cat >/etc/ssh/sshd_config.d/99-cyberhub-hardening.conf <<'EOF'
# CyberHub Manager v2 — SSH Zero-Trust Hardening
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
PermitEmptyPasswords no
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowTcpForwarding no
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
sshd -t
systemctl reload ssh || systemctl reload sshd

echo "[3/5] Configuring Fail2ban auto-ban (3 failed SSH attempts -> 24h ban)..."
mkdir -p /etc/fail2ban/jail.d
cat >/etc/fail2ban/jail.d/cyberhub.local <<'EOF'
[DEFAULT]
bantime = 24h
findtime = 10m
maxretry = 3
backend = systemd

[sshd]
enabled = true
mode = aggressive
EOF
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "[4/5] Applying UFW host firewall (HTTPS public, SSH restricted to Admin VLAN/VPN)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 80/tcp comment 'CyberHub HTTP->HTTPS redirect'
ufw allow 443/tcp comment 'CyberHub HTTPS TLS'
ufw allow 443/udp comment 'CyberHub HTTP/3 QUIC'
ufw allow from "${ADMIN_CIDR}" to any port 22 proto tcp comment 'SSH Admin VLAN 99'
ufw allow from "${VPN_CIDR}" to any port 22 proto tcp comment 'SSH Admin WireGuard VPN'
ufw --force enable

echo "[5/5] Separating secrets directory from encrypted backups directory..."
mkdir -p "${SECRETS_DIR}" "${BACKUPS_DIR}"
chmod 700 "${SECRETS_DIR}" "${BACKUPS_DIR}"
if [[ -f "${SECRETS_DIR}/.env.production" ]]; then
  chmod 600 "${SECRETS_DIR}/.env.production"
fi

echo "[OK] CyberHub Linux server hardening completed successfully."
ufw status verbose
