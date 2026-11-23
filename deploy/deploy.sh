#!/usr/bin/env bash
# ==============================================================================
# TutorGO - Deployment & Update Script
# Usage: bash deploy/deploy.sh
# ==============================================================================

set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

echo "=== TutorGO Deployment Started ==="
echo "Project root: $PROJECT_DIR"

# 1. Ensure logs directory exists
mkdir -p logs

# 2. Backend Dependencies & Build
echo "--- Building Backend ---"
cd "$PROJECT_DIR/backend"
npm install --production=false
npx prisma generate
npx prisma db push --skip-generate || echo "Database push completed or requires check"
npm run build

# 3. Frontend Dependencies & Build
echo "--- Building Frontend ---"
cd "$PROJECT_DIR/frontend"
npm install --production=false
npm run build

# 4. PM2 Reload / Start
echo "--- Reloading Applications with PM2 ---"
cd "$PROJECT_DIR"
if pm2 list | grep -q "tutorgo-backend"; then
    pm2 reload deploy/ecosystem.config.cjs
else
    pm2 start deploy/ecosystem.config.cjs
fi

pm2 save
echo "=== Deployment Finished Successfully! ==="
pm2 status
