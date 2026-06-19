# Passwordless OTP Authentication with authentik — Full Flow

> Garage Fix platform · authentik as token issuer · Telegram OTP delivery
> Backend verifies OTP out-of-band; authentik owns identity + tokens; every microservice validates offline.

---

## 1. Core idea

- **Telegram OTP is the auth gate**, verified entirely by the backend. authentik is never in the OTP path.
- **authentik issues every token.** The backend never signs a JWT — it asks authentik to mint one and relays it.
- **Microservices validate offline.** Each service checks the JWT signature against authentik's JWKS plus `iss` / `aud` / `exp`. No service calls back to authentik per request, and no service holds a secret.
- **One issuer, one provider, one audience.** All services trust the same authentik provider; role differences come from claims, not separate providers.

---

## 2. Components

| Component | Responsibility | Talks to authentik? |
|-----------|----------------|---------------------|
| **Client app** | Sends phone, OTP code, holds the short JWT | No |
| **Auth service** | Verifies OTP, provisions user, triggers token mint, manages sessions | Yes — API + token endpoint (holds secrets) |
| **Telegram Gateway** | Delivers the OTP to the user's "Verification Codes" chat (primary) | No |
| **SMS Gateway** | Delivers the OTP when the phone has no Telegram account (fallback) | No |
| **authentik** | Identity store, role groups, **signs + issues JWTs** | — (is authentik) |
| **Other microservices** | Business logic; only *validate* the JWT | Public JWKS fetch only |
| **PostgreSQL** | `devices` / `sessions` ledger (the 7-day window) | No |

---

## 3. Topology

```mermaid
graph TD
    C[Client app] -->|/auth/*| AUTH[Auth Service]
    AUTH -->|send OTP · primary| TG[Telegram Gateway]
    AUTH -->|send OTP · fallback| SG[SMS Gateway]
    AUTH -->|REST API + token endpoint| AK[(authentik)]
    AUTH -->|device / session rows| DB[(PostgreSQL)]
    C -->|Bearer JWT| MS1[Garage Service]
    C -->|Bearer JWT| MS2[SOS Service]
    C -->|Bearer JWT| MS3[other services]
    MS1 -. JWKS public keys .-> AK
    MS2 -. JWKS public keys .-> AK
    MS3 -. JWKS public keys .-> AK
```

The secret-bearing component is **only** the auth service. Microservices know just the issuer URL and audience.

---

## 4. Token model

Two tiers, distinguished by **a claim and whether a 7-day session exists** — *not* by two JWT lifetimes.

| Tier | Access token (JWT) | Session window | `profile_verified` | What it can do |
|------|--------------------|----------------|--------------------|----------------|
| **Provisional** | ~30 min | none (no refresh) | `false` | Only onboarding / profile endpoints |
| **Full** | ~30 min | 7 days (re-mint w/o OTP) | `true` | Full role-based access |

A literal 7-day JWT is deliberately avoided: a stateless JWT cannot be revoked before it expires, so the "7 days" is the **session/refresh window**, while the JWT itself stays short (~30 min). The user always holds short JWTs; a verified user simply gains the ability to silently re-mint for a week.

**Claims carried by every token** (via the `autofik` scope mapping):

| Claim | Purpose |
|-------|---------|
| `aud = autofik-platform` | Shared audience every microservice validates |
| `roles = [...]` | `user` / `garage` / `mechanic` / `admin` → authorities |
| `profile_verified` | Provisional vs full gate |
| `sub = <phone>` | Subject mode = username, so `sub` maps straight to the user |

---

## 5. authentik configuration (one-time)

1. **Signing key** — select a certificate on the provider so JWTs are signed asymmetrically and validatable via JWKS. *(Without this, offline validation is impossible.)*
2. **Role groups** — `user`, `garage`, `mechanic`, `admin`.
3. **Scope mapping** (scope name `autofik`) that injects the custom claims:
   ```python
   return {
       "aud": "autofik-platform",
       "roles": [g.name for g in request.user.ak_groups.all()],
       "profile_verified": request.user.attributes.get("profile_verified", False),
   }
   ```
4. **OAuth2 provider** — confidential client; signing key selected; **Subject mode = username**; Access Token validity `minutes=30`; scopes `openid profile email autofik`.
5. **Application** — slug `autofik` (defines `/application/o/autofik/...` discovery + JWKS). No restrictive policy binding, or the token call is blocked.
6. **Service account + API token** — used by the auth service for user/token management.
7. **Verify** — `/.well-known/openid-configuration` lists `client_credentials`; a test mint returns a JWT with `sub` = phone and the custom claims present.

---

## 6. Flows

### 6.0 OTP delivery — Telegram with SMS fallback

`/auth/start` chooses the cheapest channel that can actually reach the phone. Telegram Gateway only delivers to numbers with a Telegram account, so the backend pre-checks (free) and falls back to SMS.

```mermaid
flowchart TD
    S([POST /auth/start: phone]) --> CHK{checkSendAbility<br/>Telegram reachable?}
    CHK -->|yes| TG[Send via Telegram Gateway · $0.01]
    CHK -->|no account| SMS[Send via SMS Gateway]
    TG --> D{delivered?}
    D -->|yes| OKT[store code in Redis<br/>return channel = telegram]
    D -->|no| SMS
    SMS --> SOK{sent?}
    SOK -->|yes| OKS[store code in Redis<br/>return channel = sms]
    SOK -->|no| ERR[422 delivery_failed]
```

- **Telegram first** — `checkSendAbility` is a free pre-check, and Telegram is cheaper ($0.01 vs SMS) and high-adoption in the target region.
- **SMS fallback** — used when the number has no Telegram account, or when a Telegram send was accepted but never delivered (Telegram auto-refunds the undelivered code).
- **Response carries the channel** — `/auth/start` returns `{ channel: "telegram" | "sms" }` so the client shows the right hint ("Check your Telegram" vs "We texted you a code").
- **Downstream is identical** — the code lands in Redis either way, so `/auth/verify` and everything after it (branching, provisioning, token mint) is unchanged.

### 6.1 Register (new user)

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Auth Service
    participant T as Telegram Gateway
    participant AK as authentik

    C->>A: POST /auth/start {phone}
    A->>T: send OTP
    T-->>C: code in "Verification Codes" chat
    C->>A: POST /auth/verify {phone, code, deviceId}
    A->>A: verify OTP (Redis)
    A->>AK: GET user?username=phone  (not found)
    A->>AK: create user (profile_verified=false)
    A->>AK: create app-password token (device)
    A->>AK: mint JWT (client_credentials + app-pw)
    AK-->>A: signed JWT (30 min, profile_verified=false)
    A-->>C: {state: "register", accessToken}

    Note over C: client shows profile form
    C->>A: POST /auth/complete-profile {name, role, deviceId} + JWT
    A->>AK: PATCH user (profile_verified=true, groups)
    A->>AK: create app-password token (fresh 7-day)
    A->>A: open 7-day session row
    A->>AK: mint JWT
    AK-->>A: signed JWT (profile_verified=true, roles)
    A-->>C: {state: "login", accessToken}
```

**Steps**
1. `/auth/start` → backend picks the channel (Telegram, else SMS — see 6.0), sends the OTP, stores the code in Redis with a TTL.
2. `/auth/verify` → backend validates the code. On success it finds no existing user, so it **creates** one with `profile_verified=false`.
3. Backend mints a **provisional** 30-min JWT and returns `state: "register"`. No 7-day session yet.
4. Client collects profile details, calls `/auth/complete-profile` with the provisional JWT.
5. Backend flips `profile_verified=true`, assigns the role group, opens a **7-day session**, mints a **full** JWT, returns `state: "login"`.

### 6.2 Login (returning user) — same entry point, branches on state

Login is not a separate flow. `/auth/start` + `/auth/verify` are shared; the branch at `/auth/verify` produces register, resume, or login.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Auth Service
    participant AK as authentik

    C->>A: POST /auth/verify {phone, code, deviceId}
    A->>A: verify OTP
    A->>AK: GET user?username=phone
    AK-->>A: user record

    alt not found
        A-->>C: register path (provisional token)
    else found, inactive
        A-->>C: 403 account_disabled
    else found, profile_verified = false
        A-->>C: resume_onboarding (provisional token)
    else found, profile_verified = true
        A->>AK: create app-password token (device, 7-day)
        A->>A: open 7-day session
        A->>AK: mint JWT (client_credentials)
        AK-->>A: signed JWT
        A-->>C: {state: "login", accessToken}
    end
```

**Branch table**

| User state | Result | Token | Session |
|------------|--------|-------|---------|
| Not found | `register` | provisional 30-min | none |
| Found, `profile_verified=false` | `resume_onboarding` | provisional 30-min | none |
| Found, `profile_verified=true`, active | `login` | full 30-min | 7-day opened |
| Found, inactive/locked | `403` | — | — |

The client never picks "login" vs "register" — it sends the phone, and `state` / `profile_verified` in the response decide which screen to show.

### 6.3 Refresh (inside the 7-day window)

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Auth Service
    participant AK as authentik

    C->>A: POST /auth/refresh {sessionId}
    A->>A: session valid? (else 403)
    A->>AK: read device app-password key
    A->>AK: mint JWT (client_credentials)
    AK-->>A: fresh 30-min JWT
    A-->>C: {state: "refresh", accessToken}
```

No OTP. The backend re-uses the device's app-password token to mint a fresh 30-min JWT. After 7 days the session expires and the user re-runs OTP.

### 6.4 Logout / revocation

- **Logout this device** → delete that device's app-password token in authentik and close the session row. Future re-mints fail; the live JWT dies within its 30-min TTL.
- **Per-device** by design: each device has its own app-password token (`tg-<userpk>-<deviceId>`), so revoking one device leaves others logged in.

---

## 7. Where state lives

| Artifact | Lives in | Notes |
|----------|----------|-------|
| User identity, roles, `profile_verified` | **authentik** | Source of truth; visible in Directory → Users |
| App-password token (per device) | **authentik** (Directory → Tokens) | Long-lived (7-day) credential; never sent to client |
| Issued JWTs | minted by **authentik**, validated by services via JWKS | authentik records them (revocable); services validate offline |
| Device / session rows (7-day window) | **PostgreSQL** | Maps device → user → token identifier; the refresh ledger |

The app-password secret can stay only in authentik (read back via `view_key`); the local DB needs only the session/device record.

---

## 8. Authorization in microservices

Each microservice validates the JWT, then authorizes on claims:

```mermaid
sequenceDiagram
    participant C as Client
    participant MS as Microservice
    participant AK as authentik (JWKS)

    C->>MS: request + Bearer JWT
    MS->>AK: fetch JWKS (cached)
    MS->>MS: verify signature + iss + aud + exp
    MS->>MS: enforce profile_verified + roles
    MS-->>C: response (or 401 / 403)
```

- Signature + `iss` + `aud` + `exp` → authentication.
- `profile_verified=true` required for everything except onboarding routes.
- `roles` claim → `user` / `garage` / `mechanic` / `admin` authorities for endpoint guards.

---

## 9. Repository-pattern layout

authentik and the OTP gateway are **gateways (ports/adapters)**, not repositories. Repositories cover only your database (`sessions`, `devices`).

```
auth-service/src/
├── domain/
│   ├── entities/            Session, Device
│   └── ports/               IdentityProvider, OtpSender, SessionRepository
├── application/
│   └── AuthService          verify → branch → provision → mint orchestration
├── infrastructure/
│   ├── authentik/           AuthentikClient   (implements IdentityProvider)
│   ├── otp/                 FallbackOtpSender → TelegramOtpSender + SmsOtpSender (implements OtpSender)
│   └── persistence/         PgSessionRepository (implements SessionRepository)
├── interfaces/http/
│   ├── AuthController        thin: parse request → call AuthService
│   └── middleware/           requireJwt guard
└── config/                  DI wiring

each-other-service/src/
└── interfaces/http/middleware/   verify-jwt   (ideally a shared @autofik/auth-guard package)
```

---

## 10. Environment variables

**Auth service** (the only secret-bearing component)

```
AUTHENTIK_BASE_URL      = https://auth.autofik.app
AUTHENTIK_API_TOKEN     = <service-account token>
AUTHENTIK_CLIENT_ID     = <provider client_id>
AUTHENTIK_CLIENT_SECRET = <provider client_secret>
AUTHENTIK_SCOPE         = openid profile autofik
```

**Every other microservice** (validation only)

```
AUTHENTIK_ISSUER   = https://auth.autofik.app/application/o/autofik/
AUTHENTIK_AUDIENCE = autofik-platform
```

---

## 11. OTP channel abstraction

Both channels sit behind a single `OtpSender` port; a `FallbackOtpSender` composes Telegram + SMS and runs the selection in 6.0. The auth service just calls `sendOtp(phone)` and receives the channel that was used — it never knows or cares which gateway ran. Consequences:

- Adding, swapping, or reordering channels touches **only** the OTP layer.
- **Nothing in the authentik configuration or token logic changes** — channel selection lives entirely below the auth/identity flow.
- `/auth/verify` is channel-agnostic: the code is validated from Redis regardless of how it was delivered.

---

*Telegram OTP gate · authentik-issued JWTs · offline JWKS validation · short access token + 7-day session.*
