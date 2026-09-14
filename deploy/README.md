# SSO deployment — Cloudflare Tunnel

Runs the SSO API behind a Cloudflare Tunnel at **https://sso.evauto24.com**.
No host port is published: the container is reachable only through the
tunnel, over the private `sso-net` bridge network.

```
internet ──► Cloudflare edge ──► cloudflared (outbound QUIC) ──► sso-api:4000
```

## Layout

| Path | Purpose |
|---|---|
| `docker-compose.yaml` | The `sso-api` + `cloudflared` stack |
| `cloudflared/config.yml` | Ingress rules (hostname → origin) |
| `.env.example` | Template for the compose variables |
| `.env` | Real secrets — **gitignored, never commit** |

`.env` here holds only compose-level values. The application config still
comes from `../.env`; the compose file overrides just the handful of values
that differ inside a container (`DB_HOST`, `DB_PORT`, `REDIS_URL`, the
Authentik redirect URIs, `CORS_ORIGIN`).

## First-time setup

```bash
cd deploy
cp .env.example .env
$EDITOR .env          # paste CF_TUNNEL_TOKEN
chmod 600 .env
docker compose up -d --build
```

## Operating

```bash
docker compose ps                      # status of both containers
docker compose logs -f sso-api         # application logs
docker compose logs -f cloudflared     # connector / ingress logs
docker compose up -d --build sso-api   # redeploy after a code change
docker compose down                    # stop (tunnel goes offline)
```

Health check, straight through the edge:

```bash
curl -s https://sso.evauto24.com/health | jq
```

## Cloudflare resources

- **Zone**: `evauto24.com` (`f4963d91066b238530535abaeeb77b27`)
- **Tunnel**: `ba856db1-9850-443b-9e36-fd3230a041f9`
- **DNS**: `sso` CNAME → `ba856db1-9850-443b-9e36-fd3230a041f9.cfargotunnel.com`,
  proxied. A proxied CNAME to `*.cfargotunnel.com` is what routes edge traffic
  into the tunnel; unproxying it breaks the route.

### Ingress lives in the config file, not the dashboard

This tunnel has no remote configuration, so `cloudflared/config.yml` is the
source of truth for routing. If someone later adds a public hostname to this
tunnel in the Zero Trust dashboard, the tunnel flips to remotely-managed and
that remote config **silently overrides this file**. Pick one place and stay
there.

To add a second hostname, add an ingress rule *above* the `http_status:404`
catch-all and create the matching proxied CNAME.

## Authentik prerequisite

Authentik matches redirect URIs with `matching_mode: strict` — an exact
string compare. The `sso-user` and `sso-mechanic-freeland` providers must
each list the evauto24 callback, or the browser login flow fails at the
callback with `redirect_uri_mismatch`:

```
https://sso.evauto24.com/api/user/auth/callback        → provider "sso-user"
https://sso.evauto24.com/api/mechanic/auth/callback    → provider "sso-mechanic-freeland"
```

Add them under **Applications → Providers → <provider> → Redirect URIs**,
keeping the existing `sso.master.autofik.com` entries so both hosts work.

Verify what the API actually sends:

```bash
curl -s https://sso.evauto24.com/api/user/auth/start | jq -r .data.authUrl
```

## Datastores

`sso-api` reaches Postgres and Redis on the Docker **host** (not in this
stack) via the `host.docker.internal:host-gateway` mapping:

- Postgres `host.docker.internal:5432`, database `sso_db_master`
- Redis `host.docker.internal:6379`

Note `../.env` says `DB_PORT=5433`, which is the integration-test compose
port from `docker/docker-compose.test.yaml`. The deploy overrides it to
`5432` rather than editing `../.env`.

## Why `format: raw` on the env_file

Compose interpolates `$` in `env_file` values by default, which silently
corrupts `PLASGATE_SECRET_KEY` (it contains `$`) before it reaches the
container. `format: raw` turns interpolation off. Check a value survived:

```bash
docker compose config | grep PLASGATE_SECRET_KEY
```

## Notes

- Swagger (`/api-docs`) is disabled when `NODE_ENV=production` — see
  `src/app.ts`. A 404 there is expected, not a broken deploy.
- The tunnel token embeds the account tag, tunnel id and tunnel secret.
  Anyone holding it can serve traffic on this hostname; rotate it in Zero
  Trust if it leaks.
