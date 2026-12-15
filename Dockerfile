FROM php:8.2-apache

# Install ekstensi PHP (pdo_mysql, zip, opcache) & aktifkan modul Apache
RUN apt-get update -y && \
    apt-get install -y libmariadb-dev libzip-dev zip unzip && \
    docker-php-ext-install pdo_mysql zip opcache && \
    a2enmod rewrite headers expires && \
    rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Copy semua file project
COPY . /app/

# Simpan cadangan gambar tes bawaan di luar mount point volume (/app/uploads)
# agar tidak tertutup ketika Railway Persistent Volume terpasang di /app/uploads
RUN mkdir -p /app/uploads_seed/test && \
    if [ -d /app/uploads/test ]; then cp -a /app/uploads/test/. /app/uploads_seed/test/; fi && \
    mkdir -p /app/uploads/videos /app/uploads/submissions /app/uploads/avatars /app/uploads/test /app/uploads/assignments /app/uploads/assignment_attachments && \
    chown -R www-data:www-data /app/uploads

# Salin konfigurasi Apache, PHP, & entrypoint
COPY docker/apache/000-default.conf /etc/apache2/sites-available/000-default.conf
COPY docker/apache/mpm_prefork.conf /etc/apache2/mods-available/mpm_prefork.conf
COPY docker/apache/php-custom.ini /usr/local/etc/php/conf.d/99-gas-custom.ini
COPY docker/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && \
    rm -f /etc/apache2/mods-enabled/mpm_*.load /etc/apache2/mods-enabled/mpm_*.conf && \
    a2enmod mpm_prefork && \
    echo "ServerName localhost" > /etc/apache2/conf-available/servername.conf && \
    a2enconf servername && \
    apache2ctl -t && \
    apache2ctl -M | grep -F "mpm_prefork_module"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
