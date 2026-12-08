#!/bin/sh
# Put the ticky landing page in the web root and make nginx serve it.
set -e
SITE=/etc/nginx/sites-available/ticky.coreluma.kr
ROOT=/var/www/ticky.coreluma.kr
HERE=$(dirname "$0")
# the installer lives on GitHub Releases under a fixed name, so this link always gives the newest one
DOWNLOAD=https://github.com/hyunglee2/ticky/releases/latest/download/ticky-setup.exe

install -m 644 "$HERE/index.html" "$ROOT/index.html"
# the preview picture, tab icons and files for search engines, whichever were uploaded
for f in privacy.html og.png favicon.svg favicon.ico apple-touch-icon.png robots.txt sitemap.xml; do
  if [ -f "$HERE/$f" ]; then install -m 644 "$HERE/$f" "$ROOT/$f"; fi
done

BACKUP="$SITE.bak-$(date +%Y%m%d%H%M)"
cp "$SITE" "$BACKUP"

if grep -q 'deployment pending' "$SITE"; then
  # swap the placeholder "location /" for serving the files in the web root
  sed -i '/location \/ {/,/}/c\    root '"$ROOT"';\n    index index.html;\n\n    location / {\n        try_files $uri $uri/ /index.html;\n    }' "$SITE"
fi

if ! grep -q 'location = /download' "$SITE"; then
  # /download hands out the latest installer
  sed -i '0,/    location \/ {/s##    location = /download {\n        return 302 '"$DOWNLOAD"';\n    }\n\n    location / {#' "$SITE"
fi

if ! grep -q 'try_files $uri $uri.html' "$SITE"; then
  # /privacy opens privacy.html, without the .html
  sed -i 's#try_files $uri $uri/ /index.html;#try_files $uri $uri.html $uri/ /index.html;#' "$SITE"
fi

if cmp -s "$SITE" "$BACKUP"; then rm "$BACKUP"; fi

nginx -t
systemctl reload nginx
echo "done: https://ticky.coreluma.kr"
