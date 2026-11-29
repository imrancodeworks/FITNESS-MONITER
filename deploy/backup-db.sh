#!/usr/bin/env bash
# ==============================================================================
# Daily PostgreSQL Database Backup for Gym CRM
# Retains compressed backups for 14 days and validates backup integrity.
#
# Usage:
#   chmod +x deploy/backup-db.sh
#   ./deploy/backup-db.sh
#
# Automated cron installation (as postgres or root):
#   0 2 * * * /srv/gym-crm/deploy/backup-db.sh >> /var/log/gym-crm/backup.log 2>&1
#
# Restore command (commented reference):
#   # To restore a backup:
#   # gunzip -c /srv/backups/gym-crm-db_YYYYMMDD_HHMMSS.sql.gz | psql -U postgres -d fitness_db
# ==============================================================================

set -euo pipefail

# Configuration
BACKUP_DIR="${BACKUP_DIR:-/srv/backups}"
RETENTION_DAYS=14
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/gym-crm-db_${TIMESTAMP}.sql.gz"
DB_NAME="${DB_NAME:-fitness_db}"
DB_USER="${DB_USER:-postgres}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-5432}"

# Ensure backup directory exists with restricted permissions (0700)
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

echo "[$(date -Iseconds)] Starting database backup of '${DB_NAME}'..."

# Dump and compress database in a single stream
PGPASSWORD="${PGPASSWORD:-}" pg_dump \
  -h "$DB_HOST" \
  -p "$DB_PORT" \
  -U "$DB_USER" \
  -d "$DB_NAME" \
  --no-owner \
  --no-acl \
  | gzip -9 > "$BACKUP_FILE"

# Set secure file permissions
chmod 600 "$BACKUP_FILE"

# Backup Integrity Check: Verify gzip archive is uncorrupted
echo "[$(date -Iseconds)] Verifying backup archive integrity..."
if ! gzip -t "$BACKUP_FILE"; then
  echo "[$(date -Iseconds)] ERROR: Backup file '${BACKUP_FILE}' failed gzip integrity test!" >&2
  rm -f "$BACKUP_FILE"
  exit 1
fi

BACKUP_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
echo "[$(date -Iseconds)] Backup successful! File: ${BACKUP_FILE} (${BACKUP_SIZE})"

# Retention Policy: Clean up backups older than 14 days
echo "[$(date -Iseconds)] Pruning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -type f -name "gym-crm-db_*.sql.gz" -mtime +"$RETENTION_DAYS" -exec rm -vf {} \;

echo "[$(date -Iseconds)] Backup routine completed successfully."
