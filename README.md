# Arinox Mail

Write to an assistant, get an email or a timed sequence, approve it, and it goes out through MSG91.
It runs on Vercel, and every push to `main` puts the new version live.

- Sequences such as days 0, 5, 7 and 10, at a set time, with a different email for people who did or didn't open the last one
- Your own subject, preheader, sender name, reply address and `X-` headers
- Test emails, open counts, unsubscribe links and bounce handling
- Nothing is sent, started or added to a list until someone presses the button

## Put it on Vercel

1. **Import the repository** at https://vercel.com/new. Leave every build setting as it is and deploy. Use a Pro team: Vercel's free plan does not allow business use.
2. **Add the database.** In the project, open Storage, create a Neon Postgres database and connect it. This sets `DATABASE_URL`. The tables are created on first use.
3. **Add the settings** under Settings, Environment Variables, for Production:

   | Name | Value |
   |---|---|
   | `APP_PASSWORD` | The password for signing in. At least 12 characters |
   | `CRON_SECRET` | A long random value: `openssl rand -hex 32` |
   | `SMTP_USER` | Your MSG91 SMTP username |
   | `SMTP_PASSWORD` | Your MSG91 SMTP password |
   | `FROM_EMAIL` | Sender address on your verified MSG91 domain |
   | `FROM_NAME` | Sender name |
   | `ANTHROPIC_API_KEY` | From https://platform.claude.com. Can wait: until then the site works, but the assistant does not answer |
   | `PUBLIC_URL` | Your own address, such as `https://mail.arinox.in`, once you add it under Settings, Domains |

   Optional: `REPLY_TO`, `WEBHOOK_SECRET` (see below), `TIMEZONE` (`Asia/Kolkata`), `SMTP_HOST` (`smtp.mailer91.com`), `SMTP_PORT` (`587`), `ASSISTANT_MODEL`.

4. **Redeploy.** Vercel only uses new settings after a new deployment. The site lists anything still missing.
5. **Try it.** Sign in, ask for an email, and ask for a test copy to your own address.

Keep IP Security off in MSG91, because Vercel does not send from a fixed address.
Set `PUBLIC_URL` before you start a real sequence: unsubscribe links in emails already sent keep the old address.

## Good to know

- **Timing:** Vercel checks for due emails every 15 minutes, which works on every plan. A 10:00 email goes out shortly after 10:00. On Pro you can change `*/15 * * * *` to `* * * * *` in `vercel.json`.
- **Opens are a guide.** Some email apps block the tracking image and others load it by themselves.
- **Previews:** Vercel's preview copies never send sequences.
- **Privacy:** what you type, and the emails and contacts the assistant looks up, go to Anthropic to produce the answer.

## Connect other tools

Set `WEBHOOK_SECRET` to a long random value and send it as the header `Authorization: Bearer <value>`.

**Add people from a website form or n8n.** They get the list's running sequences from day 0. Only send people who agreed to it.

```bash
curl -X POST https://<your address>/hooks/contacts -H "Authorization: Bearer $WEBHOOK_SECRET" -H "Content-Type: application/json" -d '{"list": "Roadmap requests", "contacts": [{"email": "asha@example.com", "firstname": "Asha"}]}'
```

**Hear back from MSG91.** Under Webhook (New) in MSG91, create email webhooks to `https://<your address>/hooks/msg91` with the same header. Bad addresses and unsubscribes then stop getting email.

## Work on it on this computer

You need Node 22 and Docker. This uses a test inbox at http://localhost:8026, so nothing reaches real people.

```bash
npm install && cp dev/env.local.example .env.local && docker compose -f dev/compose.yml up -d && npm run dev
```

Open http://localhost:3000. The password is in `.env.local`. Run every test with `npm run test:all`.

The earlier Mautic setup is described in [MAUTIC.md](MAUTIC.md).
