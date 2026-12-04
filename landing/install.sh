#!/bin/sh
# Put the ticky landing page in the web root and make nginx serve it.
set -e
SITE=/etc/nginx/sites-available/ticky.coreluma.kr
ROOT=/var/www/ticky.coreluma.kr
HERE=$(dirname "$0")

install -m 644 "$HERE/index.html" "$ROOT/index.html"

if grep -q 'deployment pending' "$SITE"; then
  cp "$SITE" "$SITE.bak-$(date +%Y%m%d%H%M)"
  # swap the placeholder "location /" for serving the files in the web root
  sed -i '/location \/ {/,/}/c\    root '"$ROOT"';\n    index index.html;\n\n    location / {\n        try_files $uri $uri/ /index.html;\n    }' "$SITE"
fi

nginx -t
systemctl reload nginx
echo "done: https://ticky.coreluma.kr"
