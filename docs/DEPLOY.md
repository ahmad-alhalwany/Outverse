# Deploying Outverse (Cosonova) to Production

Single server (Hetzner or any VPS), Docker Compose, Caddy for automatic
HTTPS, Cloudflare R2 for media. The dashboard is **not** deployed here — it
lives on Vercel and talks to this server over `https://api.cosonova.com`.

> Old AWS setup (RDS + S3 + host nginx) is retired — the AWS account is
> gone. `docker-compose.aws.yml` / `docs/DEPLOY_AWS.md` are kept only as
> historical reference; don't use them for new deploys.

## 1. Create the server

- Hetzner Cloud (or any VPS), Ubuntu 22.04+, 2 GB RAM minimum.
- Note its public IPv4 address — you'll point DNS at it next.

## 2. Install Docker

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # log out/in after this
```

## 3. DNS on Cloudflare

In the Cloudflare dashboard for `cosonova.com`, add an `A` record:

| Type | Name | Value | Proxy status |
|------|------|-------|--------------|
| A | `api` | the server's IPv4 | **DNS only** (grey cloud) |

The proxy must be **off** (grey, not orange) for Caddy's own Let's Encrypt
HTTP-01 challenge on port 80 to reach the server directly. You can turn
proxying back on later once the cert is issued, but grey-cloud is simplest.

## 4. Clone and configure secrets

```bash
git clone <your-repo> outverse
cd outverse
cp .env.example .env
```

Edit `.env` — see the comments in `.env.example` for each one, in particular:

| Variable | Purpose |
|----------|---------|
| `POSTGRES_PASSWORD` | Strong DB password |
| `DJANGO_SECRET_KEY` | `python -c "import secrets; print(secrets.token_urlsafe(50))"` |
| `DJANGO_ALLOWED_HOSTS` | `api.cosonova.com,cosonova.com` — both are required, the second is for WebSocket Origin checks (chat/Forge/studio), not just HTTP |
| `CORS_ALLOWED_ORIGINS` | `https://cosonova.com` |
| `CSRF_TRUSTED_ORIGINS` | `https://cosonova.com,https://api.cosonova.com` |
| `CADDY_DOMAIN` | `api.cosonova.com` |
| `AWS_STORAGE_BUCKET_NAME` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_S3_ENDPOINT_URL` | Cloudflare R2 bucket + API token (dash.cloudflare.com → R2) |
| `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` / `STRIPE_WEBHOOK_SECRET` | Premium checkout |
| `FRONTEND_URL` | `https://cosonova.com` — Stripe checkout success/cancel redirects |
| `VAPID_*` | Run `python scripts/generate_vapid_env.py` |

## 5. Bring up the stack

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec backend python manage.py migrate
docker compose -f docker-compose.prod.yml exec backend python manage.py createsuperuser
docker compose -f docker-compose.prod.yml exec backend python manage.py seed_questions
```

Caddy (also started by the same compose file) requests its cert
automatically on first request to `api.cosonova.com` — no certbot, no manual
nginx config.

## 6. Stripe webhook

Point Stripe's webhook to:

```
https://api.cosonova.com/api/subscriptions/webhook/
```

Use the signing secret in `STRIPE_WEBHOOK_SECRET`.

## 7. Point the dashboard at the new API (Vercel)

In the Vercel project for `outverse-dashboard`, update the environment
variable and redeploy:

```
NEXT_PUBLIC_API_URL=https://api.cosonova.com
```

Vercel → Project → Settings → Environment Variables → edit
`NEXT_PUBLIC_API_URL` → Deployments → Redeploy (latest).

## 8. Scheduled jobs (cron sidecar)

`docker-compose.prod.yml` starts a `cron` service that:

- every minute: publishes due scheduled posts + premiere videos
- once daily (08:00 UTC by default): email digests
- once daily (05:00 UTC by default): refills the Emotion Vault map with worldwide drifting bottles (they expire 24h after creation)

```bash
docker compose -f docker-compose.prod.yml logs -f cron
docker compose -f docker-compose.prod.yml ps   # cron should be Up
```

Tune times in `.env` (UTC): `CRON_DIGEST_HOUR` / `CRON_DIGEST_MINUTE`.

## 9. Verify

- `https://api.cosonova.com/api/health/` — backend OK, valid HTTPS cert
- `https://cosonova.com` (on Vercel) loads and can log in
- Upload a post with an image — confirm the URL served back is the R2 endpoint/domain, not a local path
- `/premium` — checkout redirect (test mode keys first)

## 10. Updates

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec backend python manage.py migrate
```

## Security checklist

- [ ] `DJANGO_DEBUG=False`
- [ ] Unique `DJANGO_SECRET_KEY`
- [ ] HTTPS only (`DJANGO_ENABLE_HTTPS_SECURITY=True`)
- [ ] Firewall: 80, 443 open; 5432 closed externally (not published on the host at all in `docker-compose.prod.yml`)
- [ ] R2 bucket has Block Public Access on — media is served via signed URLs
- [ ] Rotate secrets before public launch

See also: `docs/security-audit.md`, `docs/TESTING.md`.
