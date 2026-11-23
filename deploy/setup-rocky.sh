#!/usr/bin/env bash
# ==============================================================================
# TutorGO - Rocky Linux 9 / 10 & RHEL Server Setup Script
# Run as root or with sudo: sudo bash deploy/setup-rocky.sh
# ==============================================================================

set -e

echo "=== 1. Updating System Packages & Enabling EPEL ==="
dnf update -y
dnf install -y epel-release
dnf install -y curl wget git tar gcc-c++ make firewalld policycoreutils-python-utils

echo "=== 2. Installing Node.js 20 LTS ==="
if ! command -v node &> /dev/null; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
    dnf install -y nodejs
fi
echo "Node version: $(node -v)"
echo "NPM version: $(npm -v)"

echo "=== 3. Installing PM2 Process Manager ==="
npm install -g pm2
pm2 --version

echo "=== 4. Installing PostgreSQL Database ==="
if ! command -v psql &> /dev/null; then
    dnf install -y postgresql-server postgresql-contrib
    # Initialize the database cluster (required on Rocky/RHEL)
    if [ ! -d "/var/lib/pgsql/data/base" ]; then
        postgresql-setup --initdb
    fi
    systemctl enable postgresql
    systemctl start postgresql
fi

echo "=== 5. Installing Nginx & Certbot ==="
dnf install -y nginx certbot python3-certbot-nginx
systemctl enable nginx
systemctl start nginx

echo "=== 6. Configuring SELinux for Reverse Proxying ==="
# CRITICAL on Rocky Linux: allows Nginx to proxy traffic to ports 3000 & 4000
setsebool -P httpd_can_network_connect 1
echo "SELinux boolean httpd_can_network_connect set to 1 (Permitted)"

echo "=== 7. Configuring Firewall (firewalld) ==="
systemctl enable firewalld
systemctl start firewalld
firewall-cmd --permanent --add-service=ssh
firewall-cmd --permanent --add-service=http
firewall-cmd --permanent --add-service=https
firewall-cmd --reload
echo "Firewall configured: SSH, HTTP (80), HTTPS (443) opened."

echo "=== 8. Creating Directory Structure ==="
mkdir -p logs
mkdir -p backend/var/uploads

echo "=== Rocky Linux Setup Complete! ==="
echo "Next steps:"
echo "1. Set up PostgreSQL user & database (see deploy/README.md)"
echo "2. Configure backend/.env and frontend/.env.local"
echo "3. Run 'bash deploy/deploy.sh'"
