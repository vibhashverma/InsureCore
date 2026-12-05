#!/bin/bash
# Runs ON the Azure VM. Encrypted (GPG AES-256, integrity protected) backup of PostgreSQL + the private document volume.
#   vm-backup.sh backup   -> /var/backups/insurecore/<stamp>.{db,docs}.gpg   (keeps 7 days)
#   vm-backup.sh drill    -> backup, tamper check, restore into scratch database insurecore_restore, verify, drop scratch
#   vm-backup.sh install  -> create the key if missing and a nightly cron entry
# LIMIT: backups stay on the same VM disk. Copy them off-host (e.g. a storage account) before relying on them.
set -euo pipefail
cd /opt/insurecore
KEY=/etc/insurecore/backup.key
OUT=/var/backups/insurecore
PSQL() { docker compose exec -T postgres psql -U insurecore -v ON_ERROR_STOP=1 "$@"; }
enc() { gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$KEY" --symmetric --cipher-algo AES256 -o "$1"; }
dec() { gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$KEY" --decrypt "$1"; }

ensure_key() {
  mkdir -p /etc/insurecore "$OUT"; chmod 700 /etc/insurecore "$OUT"
  [ -s "$KEY" ] || { openssl rand -hex 32 > "$KEY"; chmod 400 "$KEY"; }
}
backup() {
  ensure_key
  STAMP=$(date -u +%Y%m%dT%H%M%SZ)
  docker compose exec -T postgres pg_dump -U insurecore -Fc insurecore | enc "$OUT/$STAMP.db.gpg"
  docker compose exec -T api tar -C /data -cf - storage | enc "$OUT/$STAMP.docs.gpg"
  find "$OUT" -name '*.gpg' -mtime +7 -delete
  echo "BACKUP ok $STAMP db=$(stat -c%s "$OUT/$STAMP.db.gpg")B docs=$(stat -c%s "$OUT/$STAMP.docs.gpg")B"
}
COUNTS="SELECT 'users='||(SELECT count(*) FROM users)||' policies='||(SELECT count(*) FROM policies)||' claims='||(SELECT count(*) FROM claims)||' settlements='||(SELECT count(*) FROM settlements)||' documents='||(SELECT count(*) FROM documents)||' audit='||(SELECT count(*) FROM audit_logs)"
drill() {
  START=$(date +%s)
  backup
  DB=$(ls -t "$OUT"/*.db.gpg | head -1); DOCS=$(ls -t "$OUT"/*.docs.gpg | head -1)
  grep -q 'insurecore.test' "$DB" && { echo "ENCRYPT FAIL plaintext found"; exit 1; } || echo "ENCRYPT ok  no plaintext marker in backup"
  cp "$DB" /tmp/tampered.gpg; SIZE=$(stat -c%s /tmp/tampered.gpg); printf 'XXXX' | dd of=/tmp/tampered.gpg bs=1 seek=$((SIZE / 2)) conv=notrunc status=none
  if dec /tmp/tampered.gpg >/dev/null 2>&1; then echo "TAMPER FAIL accepted"; exit 1; else echo "TAMPER ok  modified backup rejected"; fi
  rm -f /tmp/tampered.gpg
  PSQL -d postgres -qc 'DROP DATABASE IF EXISTS insurecore_restore' -c 'CREATE DATABASE insurecore_restore'
  dec "$DB" | docker compose exec -T postgres pg_restore -U insurecore -d insurecore_restore --no-owner --exit-on-error
  LIVE=$(PSQL -d insurecore -Atc "$COUNTS"); REST=$(PSQL -d insurecore_restore -Atc "$COUNTS")
  echo "LIVE      $LIVE"; echo "RESTORED  $REST"
  DUP=$(PSQL -d insurecore_restore -Atc "SELECT count(*) FROM (SELECT claim_id FROM settlements GROUP BY 1 HAVING count(*)>1) x")
  IMM=$(PSQL -d insurecore_restore -Atc "UPDATE audit_logs SET action=action" 2>&1 | grep -c append-only || true)
  FILES=$(dec "$DOCS" | tar -tf - | grep -vc '/$' || true)
  PSQL -d postgres -qc 'DROP DATABASE insurecore_restore'
  echo "VERIFY    duplicate_settlements=$DUP audit_immutable_after_restore=$([ "$IMM" -ge 1 ] && echo true || echo false) document_files_in_backup=$FILES"
  if [ "$LIVE" = "$REST" ] && [ "$DUP" = 0 ] && [ "$IMM" -ge 1 ]; then echo "RESULT PASS in $(($(date +%s) - START))s"; else echo "RESULT FAIL"; exit 1; fi
}
case "${1:-backup}" in
  backup) backup ;;
  drill) drill ;;
  install) ensure_key; echo '30 20 * * * root /opt/insurecore/scripts/azure/vm-backup.sh backup >> /var/log/insurecore-backup.log 2>&1' > /etc/cron.d/insurecore-backup; echo "CRON ok  nightly 20:30 UTC" ;;
  *) echo "usage: backup|drill|install"; exit 2 ;;
esac
