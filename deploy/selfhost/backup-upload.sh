#!/bin/sh
# Inside the `backup-upload` one-off container (rclone image). ADR 0049. Copies the dumps in
# /backups to a PRIVATE S3 bucket (Cloudflare R2) when backup.env is filled in, then removes
# remote dumps past the retention (daily after 8 days, weekly after 36). It only copies: a lost
# or emptied local volume never deletes remote dumps, and pruning runs only after a copy that
# succeeded, so the newest dumps always stay. Credentials reach rclone through its environment,
# never the command line.
set -eu

if [ -z "${BACKUP_S3_BUCKET:-}" ]; then
  echo '{"event":"backup_upload_skipped","reason":"BACKUP_S3_BUCKET is empty"}'
  exit 0
fi
missing=''
[ -n "${BACKUP_S3_ENDPOINT:-}" ] || missing="$missing BACKUP_S3_ENDPOINT"
[ -n "${BACKUP_S3_ACCESS_KEY_ID:-}" ] || missing="$missing BACKUP_S3_ACCESS_KEY_ID"
[ -n "${BACKUP_S3_SECRET_ACCESS_KEY:-}" ] || missing="$missing BACKUP_S3_SECRET_ACCESS_KEY"
if [ -n "$missing" ]; then
  echo "{\"event\":\"backup_upload_error\",\"missing\":\"${missing# }\"}" >&2
  exit 1
fi

export RCLONE_S3_PROVIDER="${BACKUP_S3_PROVIDER:-Cloudflare}"
export RCLONE_S3_ENDPOINT="$BACKUP_S3_ENDPOINT"
export RCLONE_S3_REGION="${BACKUP_S3_REGION:-auto}"
export RCLONE_S3_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
export RCLONE_S3_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
# A token scoped to one bucket may not create or list buckets.
export RCLONE_S3_NO_CHECK_BUCKET=true
export RCLONE_CONFIG=/tmp/rclone.conf

dest=":s3:$BACKUP_S3_BUCKET/${BACKUP_S3_PREFIX:-db}"
for dir in daily weekly; do
  [ -d "/backups/$dir" ] || continue
  rclone copy "/backups/$dir" "$dest/$dir" --include 'scm-*.dump' --immutable --stats-one-line -v
done
# Pruning is best effort: a failure leaves extra dumps, never fewer.
rclone delete "$dest/daily" --include 'scm-*.dump' --min-age 8d ||
  echo '{"event":"backup_prune_warning","dir":"daily"}' >&2
rclone delete "$dest/weekly" --include 'scm-*.dump' --min-age 36d ||
  echo '{"event":"backup_prune_warning","dir":"weekly"}' >&2
echo '{"event":"backup_upload_done"}'
