#!/bin/sh
set -e

PORT_NUM="${PORT:-80}"
printf "Listen %s\n" "$PORT_NUM" > /etc/apache2/ports.conf

# Pastikan hanya mpm_prefork aktif (mencegah AH00534 More than one MPM loaded)
rm -f /etc/apache2/mods-enabled/mpm_*.load /etc/apache2/mods-enabled/mpm_*.conf
a2enmod mpm_prefork >/dev/null

# Pastikan seluruh subdirektori upload di persistent volume tersedia
mkdir -p /app/uploads/videos \
         /app/uploads/submissions \
         /app/uploads/avatars \
         /app/uploads/test \
         /app/uploads/assignments \
         /app/uploads/assignment_attachments

# Salin gambar tes bawaan hanya jika belum ada di volume (tanpa menimpa file eksisting)
if [ -d /app/uploads_seed/test ]; then
  for f in /app/uploads_seed/test/*; do
    [ -e "$f" ] || continue
    base="$(basename "$f")"
    [ -e "/app/uploads/test/$base" ] || cp -a "$f" "/app/uploads/test/$base"
  done
fi

chown -R www-data:www-data /app/uploads
chmod -R 775 /app/uploads

exec apache2-foreground

