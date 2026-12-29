# Arinox Outreach (Mautic 7 plugin)

Adds what Mautic lacks for slow, private outreach. No AI. Emails, templates and the day 1/3/5
sequence are ordinary Mautic emails and campaigns.

- **Lead finder** (left menu): choose industry and country, tick companies, tick people, add them
  as contacts tagged `outreach-ready`. Data comes from Hunter's API; no website is scraped.
- **`arinox:outreach:release`**: each weekday, retags a few waiting people `outreach-live`.
- **`arinox:replies:check`**: reads the reply mailbox without changing it. A reply stops that person
  and their colleagues, "stop" opts out, an out-of-office holds the sender. Exits with an error if
  the mailbox cannot be read.

## Install

1. Put this folder at `docroot/plugins/ArinoxOutreachBundle`.
2. `php bin/console cache:clear`, then `php bin/console mautic:plugins:reload`.
3. Settings, Plugins, **Arinox Outreach**: turn it on; add the Hunter key and the reply mailbox.
4. Campaign segments must require the tag `outreach-live`.
5. Use `cron/mautic` as the schedule. It sends only after a successful reply check.

## Test

Rules only:

    docker run --rm --network none -v "$PWD":/p:ro --entrypoint php mautic/mautic:latest /p/Tests/run.php

A throwaway Mautic on http://127.0.0.1:8090 with a fake Hunter and mailbox:

    export CERT_DIR="$(mktemp -d)"
    openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout "$CERT_DIR/key.pem" -out "$CERT_DIR/cert.pem" \
      -subj /CN=api.hunter.io -addext subjectAltName=DNS:api.hunter.io
    chmod 644 "$CERT_DIR"/*.pem
    docker compose -f Tests/e2e/compose.yml up -d

Then, inside the `web` container, run `update-ca-certificates`, give `www-data` the `config`, `var`
and `docroot/media` folders, and run `mautic:install` as `www-data`. The fake Hunter key is
`test-hunter-key`; the fake mailbox is host `fake`, port 1143, no encryption, password
`test-mail-password`. Remove it with `docker compose -f Tests/e2e/compose.yml down -v`.

## Limits

- A reply arriving between the check and the send can still be missed by one email.
- A reply from an unrelated address cannot be matched; block that contact by hand.
- Contacts without an outreach tag are never touched.
