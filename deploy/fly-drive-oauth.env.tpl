# Fly secrets for server-side Google Drive OAuth (docs/drive-server-oauth.md).
# op:// references only — safe to commit. Materialize with:
#   op run --env-file=deploy/fly-drive-oauth.env.tpl -- sh -c 'fly secrets set -a musicforge --stage \
#     GOOGLE_DRIVE_OAUTH_CLIENT_ID="$GOOGLE_DRIVE_OAUTH_CLIENT_ID" \
#     GOOGLE_DRIVE_OAUTH_CLIENT_SECRET="$GOOGLE_DRIVE_OAUTH_CLIENT_SECRET" \
#     GOOGLE_DRIVE_OAUTH_REDIRECT_URI="$GOOGLE_DRIVE_OAUTH_REDIRECT_URI" \
#     GOOGLE_DRIVE_OAUTH_FRONTEND_URL="$GOOGLE_DRIVE_OAUTH_FRONTEND_URL" \
#     DRIVE_TOKEN_ENCRYPTION_KEY="$DRIVE_TOKEN_ENCRYPTION_KEY"'
# --stage defers the restart to the next `fly deploy`.
GOOGLE_DRIVE_OAUTH_CLIENT_ID=op://dev-secrets/musicforge-drive-oauth/client_id
GOOGLE_DRIVE_OAUTH_CLIENT_SECRET=op://dev-secrets/musicforge-drive-oauth/client_secret
GOOGLE_DRIVE_OAUTH_REDIRECT_URI=https://www.musicforge.org/api/v2/drive/oauth/callback
GOOGLE_DRIVE_OAUTH_FRONTEND_URL=https://www.musicforge.org
DRIVE_TOKEN_ENCRYPTION_KEY=op://dev-secrets/musicforge-drive-oauth/encryption_key
