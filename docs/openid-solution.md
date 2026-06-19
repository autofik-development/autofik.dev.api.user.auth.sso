# OpenID Connect Solution — Mobile & Web with Authentik

---

## The Core Problem

Your login method is **phone OTP** — not username/password.
Authentik's standard login UI uses username/password.
This creates a mismatch with the standard OIDC redirect flow.

You have two paths to solve this:

---

## Path 1 — Pragmatic Hybrid (Recommended, Low Risk)

Keep your OTP verification as-is. Fix the token layer to use proper OIDC tokens
from Authentik instead of your own custom JWTs.

### How It Works

```
Client (mobile/web)
  → POST /api/user/otp/verify   (your SSO API)
      ├── verify OTP (your logic)
      ├── find/create user in Authentik (already done)
      ├── call Authentik password grant  ← get REAL Authentik OIDC tokens
      └── return Authentik tokens to client  ← NOT your own JWT
  ← { access_token, refresh_token, id_token, expires_in }

Client validates token via Authentik JWKS
GET /application/o/{slug}/jwks/
```

### What Changes in Code

| File | Change |
|---|---|
| `userAuthService.ts` | Return Authentik's `access_token` instead of `jwt.sign()` |
| `userAuthService.ts` | Add `scope: 'openid profile email offline_access'` to token request |
| `SessionService.ts` | Store Authentik token hash instead of custom JWT hash |
| `userMiddleware.ts` | Validate token using Authentik JWKS (use `jwks-rsa` — already installed) |

### Token Flow After Change

```
Current:   your server signs JWT → client gets your JWT
New:       Authentik issues OIDC token → client gets Authentik token
```

### Scopes to Request

```
openid          → enables OIDC, issues id_token
profile         → first_name, last_name, username
email           → email address
offline_access  → enables refresh token
```

### Pros / Cons

| Pros | Cons |
|---|---|
| Low code change | Still uses password grant (deprecated in OAuth 2.1) |
| No Authentik UI customization needed | Not a full redirect-based SSO |
| Works immediately for mobile + web | Third-party apps still need your SSO API |
| Tokens validated by Authentik JWKS | |

---

## Path 2 — Full OIDC Authorization Code + PKCE

Standard OAuth2/OIDC flow. Used by Google, Facebook, Apple Sign In.
Requires building a custom Authentik login flow that handles phone OTP.

### How It Works

```
Web / Mobile
  → redirect to Authentik /application/o/authorize/
    ?response_type=code
    &client_id=your_client_id
    &redirect_uri=yourapp://callback
    &scope=openid profile email offline_access
    &code_challenge=PKCE_CHALLENGE
    &code_challenge_method=S256

  ← Authentik shows login UI
    (custom flow: phone input → OTP verify → done)

  ← redirect back to app with ?code=AUTH_CODE

  → POST /application/o/token/
    { grant_type: authorization_code, code, code_verifier }

  ← { access_token, refresh_token, id_token, expires_in }
```

### PKCE — Why It Is Required for Mobile

Mobile apps cannot store `client_secret` securely (it would be in the APK/IPA).
PKCE replaces the secret with a cryptographic challenge generated at runtime.

```
Mobile generates:
  code_verifier  = random 43-128 char string
  code_challenge = base64url(sha256(code_verifier))

Sends code_challenge in authorize request
Sends code_verifier in token exchange
Authentik verifies they match — no secret needed
```

### Web App Flow

```
Browser
  → /application/o/authorize/   (redirect to Authentik)
  ← Authentik custom login page  (phone OTP flow)
  ← redirect back with ?code=AUTH_CODE
  → backend exchanges code for tokens
  ← stores tokens in httpOnly cookie
```

### Mobile App Flow

```
iOS/Android
  → open system browser (ASWebAuthenticationSession / Custom Tabs)
  → /application/o/authorize/
  ← Authentik custom login page
  ← redirect back via deep link  yourapp://callback?code=AUTH_CODE
  → exchange code for tokens
  ← store tokens in Keychain / Keystore
```

### Custom Authentik Flow Required

Authentik's default login is username/password.
You must build a custom flow in Authentik Admin UI:

```
Flow: phone-otp-login
  Stage 1: Custom identification (phone number input)
  Stage 2: OTP verification (call your SSO API or a webhook)
  Stage 3: User Login (attach session)
```

This requires either:
- A custom Authentik stage using their expression policies
- Or an external webhook stage that calls your OTP verification API

### Pros / Cons

| Pros | Cons |
|---|---|
| True standard OIDC | Complex Authentik flow configuration |
| No password grant | Custom stage development needed |
| Works with any OAuth2-aware resource server | More moving parts |
| Industry standard for mobile SSO | Higher initial setup time |
| Apple / Google Sign In style UX | |

---

## Comparison

| | Path 1 (Hybrid) | Path 2 (Full OIDC) |
|---|---|---|
| Implementation time | Days | Weeks |
| Authentik customization | None | Custom flow required |
| Grant type used | Password (deprecated) | Authorization Code + PKCE |
| Token issuer | Authentik | Authentik |
| Token validation | Authentik JWKS | Authentik JWKS |
| Works for mobile | ✅ Yes | ✅ Yes |
| Works for web | ✅ Yes | ✅ Yes |
| Standard compliant | ⚠️ Partial | ✅ Full |
| Federation with other apps | ⚠️ Limited | ✅ Full |
| Risk | Low | Medium |

---

## Recommendation

**Start with Path 1.** It fixes the most critical issue (custom JWTs replaced with
real OIDC tokens validated via JWKS) with minimal risk and no Authentik UI changes.

**Migrate to Path 2** when you need:
- True SSO across multiple apps (one login session, all apps)
- Mobile app store compliance (some stores require PKCE)
- Third-party resource servers that validate tokens independently

---

## Implementation Order for Path 1

### Step 1 — Add scopes to token request

In `src/config/authentikConfigs.ts` → `getToken()`:

```
grant_type: 'password'
username: ...
password: ...
scope: 'openid profile email offline_access'   ← add this
```

### Step 2 — Return Authentik tokens to client

In `src/services/userAuthService.ts` → `createSessionTokens()`:

```
Stop:   jwt.sign(...)               ← remove custom JWT
Start:  return authentikClient.getToken(username, password)
        → use access_token, refresh_token, expires_in from Authentik
```

### Step 3 — Validate tokens via JWKS

In `src/middleware/userMiddleware.ts` (currently empty):

```
Use jwks-rsa (already in package.json) to fetch Authentik's public keys
Validate incoming Bearer token against JWKS endpoint
GET /application/o/{slug}/jwks/
```

### Step 4 — Token refresh

Use Authentik's refresh token grant directly:

```
POST /application/o/token/
grant_type: refresh_token
refresh_token: ...
```

---

## Environment Variables Needed for Path 1

```env
AUTHENTIK_URL=http://localhost:9000
AUTHENTIK_CLIENT_ID=your_client_id
AUTHENTIK_CLIENT_SECRET=your_client_secret
AUTHENTIK_APP_SLUG=your-app-slug          ← needed for JWKS URL
```

JWKS URL will be:
```
{AUTHENTIK_URL}/application/o/{AUTHENTIK_APP_SLUG}/jwks/
```
