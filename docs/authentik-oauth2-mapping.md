# Authentik OAuth2 — Implementation Mapping

Reference: https://docs.goauthentik.io/add-secure-apps/providers/oauth2/

---

## Endpoints

| Authentik Endpoint | Code Location | Status |
|---|---|---|
| `POST /application/o/token/` | `authentikConfigs.ts` → `getToken()`, `refreshToken()` | ✅ Used |
| `GET /application/o/userinfo/` | `authentikConfigs.ts` → `getUserInfo()` | ✅ Implemented — not called in main login flow |
| `POST /application/o/revoke/` | `authentikConfigs.ts` → `revokeToken()` | ✅ Implemented |
| `POST /api/v3/core/users/` | `authentikConfigs.ts` → `registerUser()` | ✅ Used for user provisioning (Admin API, not OAuth2) |
| `GET /application/o/{slug}/jwks/` | — | ❌ Not used |
| `GET /application/o/{slug}/.well-known/openid-configuration` | — | ❌ Not used |
| `POST /application/o/introspect/` | — | ❌ Not used |
| `GET /application/o/authorize/` | — | ❌ Not used |
| `POST /application/o/{slug}/end-session/` | — | ❌ Not used |

---

## Grant Types

| Grant Type | Authentik Supports | Currently Used | Notes |
|---|---|---|---|
| Password Grant | ✅ | ✅ | Used in `getToken()`. Deprecated in OAuth 2.1 |
| Refresh Token Grant | ✅ | ✅ | Used in `refreshToken()`. Requires `offline_access` scope — currently never requested |
| Authorization Code + PKCE | ✅ Recommended | ❌ | Standard redirect-based SSO flow, not implemented |
| Client Credentials | ✅ | ❌ | For machine-to-machine |
| Device Code | ✅ | ❌ | For input-constrained devices |

---

## Scopes

| Scope | Required For | Requested |
|---|---|---|
| `openid` | OIDC ID token | ❌ Never requested |
| `profile` | Name, picture fields | ❌ Never requested |
| `email` | Email field in userinfo | ❌ Never requested |
| `offline_access` | Refresh token issuance | ❌ Never requested |

No scopes are explicitly passed in any token request. Authentik may return tokens with default scopes, but refresh token behaviour is undefined without `offline_access`.

---

## Dual Token System (Critical Finding)

The system runs two parallel token pipelines:

```
Authentik tokens
  └── obtained internally via password grant
  └── never returned to the client
  └── Authentik revocation / JWKS / introspection are all bypassed

App JWTs (JWT_SECRET)
  └── generated in userAuthService.ts after OTP/Telegram verification
  └── what clients actually receive and present on every request
  └── stored (hashed) in the local Session table
```

Relevant code in `src/services/userAuthService.ts`:

```ts
// Line 299 — app issues its own JWT, not Authentik's token
const accessToken = jwt.sign({ sub: userId, provider }, JWT_SECRET, { expiresIn: ACCESS_TOKEN_EXP });
const refreshToken = jwt.sign({ sub: userId, tokenType: 'refresh' }, JWT_SECRET, { expiresIn: REFRESH_TOKEN_EXP });
```

---

## Actual Flow vs Standard Authentik SSO Flow

### Standard Authentik OAuth2 (Authorization Code)
```
Client
  → GET /application/o/authorize/   (redirect to Authentik login UI)
  ← Authentik login page
  → user authenticates on Authentik
  ← redirect back with ?code=AUTH_CODE
  → POST /application/o/token/      (exchange code for tokens)
  ← Authentik-issued access_token + refresh_token + id_token
  → client presents Authentik access_token to resource servers
  → resource servers validate via JWKS
```

### Current Implementation Flow
```
Client
  → POST /otp/request               (phone number)
  ← requestId
  → POST /otp/verify                (phone + OTP code)
     ├── otpService.verifyOtp()     validate OTP against DB
     ├── authentikClient.registerUser()   provision/find user in Authentik via Admin API
     ├── authentikClient.getToken()       password grant (internal only, result discarded)
     └── jwt.sign(...)              issue app's own JWT
  ← app access_token + refresh_token (your JWTs, not Authentik's)
```

Authentik is acting as a **user directory**, not as the token authority.

---

## Consequence Table

| Capability | Standard SSO | Current Implementation |
|---|---|---|
| Token issuer | Authentik | This server (`JWT_SECRET`) |
| Token validation by third parties | Via Authentik JWKS | Not possible without `JWT_SECRET` |
| Session revocation | Authentik end-session | Local `Session` table |
| MFA / policies enforced by Authentik | ✅ | ❌ Bypassed (password grant skips Authentik UI) |
| User login UI | Authentik hosted page | This API (OTP + Telegram) |
| `offline_access` for refresh tokens | Required | Never requested |
| Federation / SSO across multiple apps | ✅ | ❌ Each app would need `JWT_SECRET` |

---

## When the Current Architecture Is Fine

- All token consumers are internal services that share `JWT_SECRET`
- No third-party resource servers need to independently validate tokens
- Authentik MFA flows are not required (OTP replaces it)
- No browser-based redirect SSO is needed

## When It Becomes a Problem

- Another service (mobile app, partner API) needs to validate tokens independently → needs JWKS
- True SSO across multiple apps (one login, multiple services) → needs Authorization Code flow
- Authentik policies / MFA need to gate login → password grant bypasses them
- Refresh tokens behave unpredictably without `offline_access` scope

---

## Recommended Next Steps (if moving toward standard SSO)

1. Add `scope: 'openid profile email offline_access'` to all token requests
2. Replace custom JWT issuance with forwarding Authentik's `access_token` directly to clients
3. Implement JWKS-based token validation in middleware (using `jwks-rsa`, already a dependency)
4. Use Authorization Code + PKCE flow for browser/mobile clients
5. Use `end-session` endpoint on logout instead of only local session revocation
