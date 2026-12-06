#!/usr/bin/env bash
# Build for Vercel: API (dist/), database migrations + idempotent seed, then the frontend (web/dist).
set -euo pipefail

npm run build

# Migrations need a direct (non-pooled) connection; Neon provides DATABASE_URL_UNPOOLED.
DIRECT_URL="${DATABASE_URL_UNPOOLED:-${POSTGRES_URL_NON_POOLING:-$DATABASE_URL}}"
DATABASE_URL="$DIRECT_URL" npx prisma migrate deploy
DATABASE_URL="$DIRECT_URL" npx prisma db seed

cd web
npm ci --include=dev
npm run build
