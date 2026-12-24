# Arinox Mautic

Local Mautic email marketing setup, based on `examples/basic` from
[mautic/docker-mautic](https://github.com/mautic/docker-mautic).
For local use only: it has no HTTPS, so tracking and unsubscribe links work only on the machine running it.

## Set up

1. Create `.env` with strong random database passwords:

   ```bash
   (umask 077; while IFS= read -r l; do case "$l" in MYSQL_PASSWORD=|MYSQL_ROOT_PASSWORD=) echo "$l$(openssl rand -hex 24)";; *) echo "$l";; esac; done < .env.example > .env)
   ```

2. Start it:

   ```bash
   docker compose up -d
   ```

3. Open http://localhost:8080 and follow the installer.

**On the database page, fill in the password** (`MYSQL_PASSWORD` from `.env`). If it is left blank, Mautic 7.2.4
passes the connection check, then saves an empty password and fails with "Access denied (using password: NO)".
To recover before the install has finished:

```bash
docker compose exec mautic_web cp /templates/local.php /var/www/html/config/local.php
```

Then open http://localhost:8080/installer/step/1.1 to continue.

## Reset the admin password

Sets a new password for the user `admin` and clears the login lockout (3 attempts per 30 minutes):

```bash
./reset-admin-password.sh
```

## Rules

- Never commit `.env`, `mautic/` (its config holds the database and SMTP passwords) or contact lists.
- Enter the SMTP password only in Mautic's settings page.
- Email only contacts who have opted in.
# email-smtp
# email-smtp
