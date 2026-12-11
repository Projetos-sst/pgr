#!/usr/bin/env bash
# Testes de integração no Postgres LOCAL descartável (container qa-pg16, porta 5433).
# Uso: bash itest.sh [--fresh] [padrões de caminho do jest...]
#   --fresh  recria o banco sst_test (descartável) e aplica o bootstrap do CI.
# Nunca aponta para Supabase: o host é fixo em localhost:5433 e o container é conferido antes.
set -euo pipefail
REPO="$(git rev-parse --show-toplevel)"
cd "$REPO"
CONTAINER=qa-pg16
PORT=5433
DB=sst_test
docker inspect -f '{{.State.Running}}' "$CONTAINER" | grep -q true || docker start "$CONTAINER" >/dev/null
for i in $(seq 1 30); do docker exec "$CONTAINER" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
# a porta publicada precisa ser a do container local
docker port "$CONTAINER" 5432/tcp | grep -q ":$PORT$" || { echo "porta $PORT não é do $CONTAINER; abortando"; exit 2; }
PGPASS_ADMIN="$(docker exec "$CONTAINER" printenv POSTGRES_PASSWORD)"
if [ "${1:-}" = "--fresh" ]; then
  shift
  docker exec "$CONTAINER" psql -U postgres -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE);" -c "CREATE DATABASE $DB;"
  docker exec -i "$CONTAINER" psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 -q < scripts/ci-integration-bootstrap.sql
fi
export INTEGRATION_DATABASE_URL="postgresql://app_runtime:app_runtime@localhost:$PORT/$DB"
export INTEGRATION_APP_RUNTIME_URL="$INTEGRATION_DATABASE_URL"
export INTEGRATION_DATABASE_URL_ADMIN="postgresql://postgres:${PGPASS_ADMIN}@localhost:$PORT/$DB"
# o jest não deve herdar conexões remotas do .env.local
export DATABASE_URL="postgresql://app_runtime:app_runtime@localhost:$PORT/$DB"
export DATABASE_URL_UNPOOLED="$INTEGRATION_DATABASE_URL_ADMIN"
if [ "$#" -gt 0 ]; then
  pat="$(IFS='|'; echo "$*")"
  npx jest --selectProjects integration --runInBand --testPathPatterns "$pat"
else
  npx jest --selectProjects integration --runInBand
fi
