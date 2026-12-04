#!/bin/bash
# Start the Next.js dev server against the Neon PLATFORM database with the
# 3boxes-hrms-demo tenant (local E2E for the preboarding module).
# Credentials are parsed from scripts/seed-demo-candidates.mjs (already in repo)
# and are never echoed.
set -e
cd /home/z/my-project

SRC="scripts/seed-demo-candidates.mjs"
HOST=$(grep -oE "HOST = '[^']+'" "$SRC" | cut -d"'" -f2)
USER=$(grep -oE "USER = '[^']+'" "$SRC" | cut -d"'" -f2)
PASS=$(grep -oE "PASS = '[^']+'" "$SRC" | cut -d"'" -f2)

export DATABASE_URL="postgresql://${USER}:${PASS}@${HOST}/neondb?sslmode=require&connect_timeout=30"
export DIRECT_URL="$DATABASE_URL"
export TEST_TENANT_SLUG="3boxes-hrms-demo"
export PORT=3000

mkdir -p /tmp/pb-e2e
nohup npm run dev > /tmp/pb-e2e/dev.log 2>&1 &
echo $! > /tmp/pb-e2e/dev.pid
echo "dev server starting (pid $(cat /tmp/pb-e2e/dev.pid)) — log: /tmp/pb-e2e/dev.log"
