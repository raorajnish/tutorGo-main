#!/usr/bin/env bash
# ==============================================================================
# TutorGO - Initial Server Setup Script (Ubuntu 22.04 / 24.04 LTS)
# Run as root or with sudo: sudo bash deploy/setup.sh
# ==============================================================================

set -e

echo "=== 1. Updating System Packages ==="
apt-get update && apt-get upgrade -y
apt-get install -y curl wget git build-essential nginx certbot python3-certbot-nginx ufw

echo "=== 2. Installing Node.js 20 LTS ==="
if ! command -v node &> /dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
fi
echo "Node version: $(node -v)"
echo "NPM version: $(npm -v)"

echo "=== 3. Installing PM2 Process Manager ==="
npm install -g pm2
pm2 --version

echo "=== 4. Installing PostgreSQL Database ==="
if ! command -v psql &> /dev/null; then
    apt-get install -y postgresql postgresql-contrib
    systemctl enable postgresql
    systemctl start postgresql
fi

echo "=== 5. Configuring Firewall (UFW) ==="
ufw allow OpenSSH
ufw allow 'Nginx Full'
# ufw --force enable

echo "=== 6. Creating Application Directory Structure ==="
mkdir -p logs
mkdir -p backend/var/uploads

echo "=== Setup Complete! ==="
echo "Next steps:"
echo "1. Set up your PostgreSQL database and user"
echo "2. Copy backend/.env.example to backend/.env and fill secrets"
echo "3. Copy frontend/.env.example to frontend/.env.local"
echo "4. Run 'bash deploy/deploy.sh'"
