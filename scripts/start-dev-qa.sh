#!/bin/bash
# QA dev server: local Postgres :5433 + local SMTP sink :1025
cd /home/z/deploy/3boxes-hrms
export DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5433/postgres'
export TEST_TENANT_SLUG='local-dev'
export JWT_SECRET='local-qa-secret-3boxes-hrms'
export SITE_MODE=demo
export NEXT_PUBLIC_SITE_MODE=demo
export SMTP_HOST=127.0.0.1
export SMTP_PORT=1025
export SMTP_ENCRYPTION=none
export SMTP_FROM_EMAIL='hr@local.3boxeshrms.com'
export SMTP_FROM_NAME='3 Boxes QA'
export EMAIL_FROM='hr@local.3boxeshrms.com'
export NEXT_PUBLIC_BASE_URL=http://localhost:3000
export NEXT_PUBLIC_ROOT_DOMAIN=3boxeshrms.com
export NOTIFICATION_BASE_URL=http://localhost:3000
export CRON_SECRET=local-cron-secret
npx next dev -p 3000 > /tmp/qa-devserver.log 2>&1
