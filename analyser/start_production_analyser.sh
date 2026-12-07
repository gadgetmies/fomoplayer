#!/usr/bin/env bash
# Starts the analyser against production (analyse_all.sh --previews) in its own
# tmux server. Credentials and the API URL are read from Railway at launch and
# only exported to the analyser's processes; nothing is written to disk or printed.
#
# Needs: the Railway CLI logged in and this checkout linked (`railway link`).
# Extra arguments go to analyse_all.sh, e.g. --no-attach.
#
# Settings (environment, all optional):
#   ANALYSER_RAILWAY_SERVICE      Railway service to read variables from (fomoplayer)
#   ANALYSER_RAILWAY_ENVIRONMENT  Railway environment (production)
#   FOMOPLAYER_API_URL            backend API, including /api (Railway's API_URL)
#   LOCAL_FINGERPRINT_PGDATA      data directory of the local fingerprint Postgres
#                                 (/Volumes/DJ/fomoplayer-fingerprints/pg)
#   POSTGRES_BIN_DIR              where pg_ctl is (/opt/homebrew/opt/postgresql@17/bin)
set -euo pipefail

ANALYSER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAILWAY_SERVICE="${ANALYSER_RAILWAY_SERVICE:-fomoplayer}"
RAILWAY_ENVIRONMENT_NAME="${ANALYSER_RAILWAY_ENVIRONMENT:-production}"
export MPLBACKEND=Agg

railway_api_url=
while IFS='=' read -r key value; do
  case "$key" in
    API_URL) railway_api_url="$value" ;;
    AUDIO_SAMPLE_STORAGE_HOST)
      value=${value#https://}; value=${value#http://}
      export WAVEFORM_STORAGE_HOST="${value%/}" ;;
    AUDIO_SAMPLE_STORAGE_BUCKET_NAME|AUDIO_SAMPLE_STORAGE_BUCKET_ACCESS_KEY|AUDIO_SAMPLE_STORAGE_BUCKET_SECRET_KEY|AUDIO_SAMPLE_STORAGE_REGION)
      export "WAVEFORM_STORAGE_${key#AUDIO_SAMPLE_STORAGE_}=$value" ;;
    SPOTIFY_CLIENT_ID)     export SPOTIPY_CLIENT_ID="$value" ;;
    SPOTIFY_CLIENT_SECRET) export SPOTIPY_CLIENT_SECRET="$value" ;;
  esac
done < <(cd "$ANALYSER_DIR/.." && railway variables -s "$RAILWAY_SERVICE" -e "$RAILWAY_ENVIRONMENT_NAME" --kv)

: "${WAVEFORM_STORAGE_BUCKET_SECRET_KEY:?bucket credentials not found; is the checkout linked with 'railway link'?}"
export FOMOPLAYER_API_URL="${FOMOPLAYER_API_URL:-$railway_api_url}"
: "${FOMOPLAYER_API_URL:?API_URL not found in Railway; set FOMOPLAYER_API_URL (including /api)}"

# Sample matching reads fingerprints from the local Postgres (see "Local
# fingerprint database" in README.md); start it if it is down.
PG_BIN="${POSTGRES_BIN_DIR:-/opt/homebrew/opt/postgresql@17/bin}"
FINGERPRINT_PGDATA="${LOCAL_FINGERPRINT_PGDATA:-/Volumes/DJ/fomoplayer-fingerprints/pg}"
if ! "$PG_BIN/pg_ctl" -D "$FINGERPRINT_PGDATA" status >/dev/null 2>&1; then
  if [ ! -d "$FINGERPRINT_PGDATA" ]; then
    echo "The local fingerprint database is missing at $FINGERPRINT_PGDATA; is its drive mounted?" >&2
    exit 1
  fi
  echo "Starting the local fingerprint Postgres in $FINGERPRINT_PGDATA..." >&2
  "$PG_BIN/pg_ctl" -D "$FINGERPRINT_PGDATA" -l "$(dirname "$FINGERPRINT_PGDATA")/server.log" -w -t 600 start >&2
fi

# The analyser gets its own tmux server, separate from other sessions; its
# windows inherit the credentials exported above.
unset TMUX                                   # in case this is started from inside another tmux session
export TMUX_TMPDIR="$HOME/.fomo-analyser-tmux"
mkdir -p "$TMUX_TMPDIR"
if tmux has-session -t analyser 2>/dev/null; then
  echo "The analyser is already running. Attach: TMUX_TMPDIR=$TMUX_TMPDIR tmux attach -t analyser  Stop: TMUX_TMPDIR=$TMUX_TMPDIR tmux kill-server" >&2
  exit 1
fi

export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"   # Panako needs a full JDK (see "Java runtime for Panako")
cd "$ANALYSER_DIR"
exec ./analyse_all.sh --previews --skip-sanity-confirmation "$@"
