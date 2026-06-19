# SSO Implementation Guideline — Mobile & Web

---

## Overview

This service is the single authentication backend for both mobile and web clients.
All authentication flows go through this API. Clients receive JWT tokens and use them
on every subsequent request.

```
Mobile App  ─┐
Web App     ─┼──→  SSO API (this service)  ──→  Authentik (user store)
Other Apps  ─┘                             ──→  PostgreSQL (sessions, users)
                                           ──→  Telegram Gateway (OTP delivery)
```

---

## Authentication Flows

### Flow 1 — Phone OTP Login / Register (Primary Flow)

This is the main login method. Works for both mobile and web.

```
1. Client sends phone number
   POST /api/user/otp/request
   { "phone": "+85512345678" }
   ← { requestId, expiresAt }

2. Telegram Gateway delivers 6-digit code to user's Telegram app
   (no bot start required — uses Telegram Gateway)

3. Client sends code + requestId
   POST /api/user/otp/verify
   { "phone": "+85512345678", "code": "123456", "requestId": "uuid" }
   ← { accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt,
       sessionId, isNewUser, user }

4. Client stores both tokens securely
   - Mobile: Keychain (iOS) / Keystore (Android)
   - Web: httpOnly cookie or memory (NOT localStorage)

5. Client uses accessToken on every request
   Authorization: Bearer <accessToken>
```

---

### Flow 2 — Telegram Login Widget (Web Only)

For web apps that want "Login with Telegram" button.

```
1. Web app renders Telegram Login Widget (Telegram's JS script)
2. User clicks → Telegram pops up → user approves
3. Telegram returns signed payload to your callback URL
4. Web app sends payload to your API
   POST /api/user/telegram/login
   { id, first_name, last_name, username, photo_url, auth_date, hash }
   ← { accessToken, refreshToken, sessionId, isNewUser, user }
```

---

### Flow 3 — Token Refresh (Both Mobile & Web)

Access tokens expire (default 15 minutes). Client must refresh silently.

```
POST /api/user/token/refresh        ← NOT YET IMPLEMENTED
{ "refreshToken": "..." }
← { accessToken, refreshToken, accessTokenExpiresAt, refreshTokenExpiresAt }
```

> This endpoint is missing and must be built. See Missing Pieces section.

---

### Flow 4 — Logout

```
POST /api/user/logout               ← NOT YET IMPLEMENTED
Authorization: Bearer <accessToken>
← { success: true }
```

> This endpoint is missing and must be built. See Missing Pieces section.

---

## Current API Endpoints

| Method | Endpoint | Status | Description |
|---|---|---|---|
| POST | `/api/user/otp/request` | ✅ Done | Request OTP via phone |
| POST | `/api/user/otp/verify` | ✅ Done | Verify OTP → login or register |
| POST | `/api/user/telegram/otp/request` | ✅ Done | OTP via linked Telegram bot |
| POST | `/api/user/telegram/otp/verify` | ✅ Done | Verify Telegram OTP |
| POST | `/api/user/telegram/link/request` | ✅ Done | Get bot deep link token |
| POST | `/api/user/telegram/link/confirm` | ✅ Done | Confirm bot link |
| POST | `/api/user/profile` | ✅ Done | Update user profile |
| GET | `/health` | ✅ Done | Health check |
| POST | `/api/user/token/refresh` | ❌ Missing | Refresh access token |
| POST | `/api/user/logout` | ❌ Missing | Revoke session |

---

## Telegram Gateway Integration (Option B — Recommended)

Replace current bot-based OTP delivery with Telegram Gateway.
Users no longer need to start a bot first.

### What Changes

| File | Change |
|---|---|
| `src/services/telegramOtpService.ts` | Replace bot sendMessage with Gateway API call |
| `src/services/otpService.ts` | Swap delivery call only — verification logic stays |
| `.env` | Add `TELEGRAM_GATEWAY_TOKEN` |

### New Environment Variables

```env
TELEGRAM_GATEWAY_TOKEN=your_gateway_access_token
```

### New Delivery Flow (Option B)

```
Current:  your server generates code → bot sends to chat_id (requires /start)
New:      your server generates code → Gateway sends to phone number (no bot needed)
```

Cost: $0.01 per delivered message. Free for testing on your own number.

### Gateway API Calls

```
Send:    POST https://gatewayapi.telegram.org/sendVerificationMessage
         Authorization: Bearer <TELEGRAM_GATEWAY_TOKEN>
         { phone_number, code, ttl: 300 }
         ← { request_id }

Verify:  your existing hash comparison in otpService.ts (unchanged)
```

---

## Token Strategy

### What Tokens Are Issued

| Token | Expiry | Storage |
|---|---|---|
| `accessToken` | 15 minutes | Memory / httpOnly cookie |
| `refreshToken` | 7 days | Keychain / httpOnly cookie |

Both tokens are signed with `JWT_SECRET`. Sessions are stored in the `sessions` table
with hashed token values for lookup.

### Token Verification Flow (Protected Routes)

```
Client request with Authorization: Bearer <accessToken>
  → jwt.verify(token, JWT_SECRET)          signature + expiry check
  → sessionService.validateAccessToken()   hash lookup in sessions table
  → both must pass → request proceeds
```

### Refresh Token Flow

```
accessToken expires (401)
  → client sends refreshToken to POST /api/user/token/refresh
  → server validates refreshToken signature + session lookup
  → server issues new accessToken + new refreshToken (rotation)
  → server updates session record
  → client stores new tokens
```

---

## Missing Pieces to Implement

### 1. Auth Middleware (High Priority)

`src/middleware/userMiddleware.ts` is empty. Token verification is copy-pasted inline
in the controller. Extract to reusable middleware:

```
src/middleware/userMiddleware.ts
  → verifyToken(req, res, next)
      ├── extract Bearer token
      ├── jwt.verify()
      └── sessionService.validateAccessToken()
```

Apply to all protected routes: `router.use(verifyToken)`

---

### 2. Token Refresh Endpoint (High Priority)

`SessionService.validateRefreshToken()` exists but no route calls it.
Add to controller:

```
POST /api/user/token/refresh
  → validate refreshToken
  → issue new accessToken + refreshToken
  → update session (token rotation)
  ← new tokens
```

---

### 3. Logout Endpoint (High Priority)

```
POST /api/user/logout
  → extract accessToken from header
  → sessionService.revokeSession(sessionId)
  ← { success: true }
```

---

### 4. Fix Token Encryption (Security)

`SessionService.encryptToken()` is currently just base64 — not real encryption.
Replace with AES-256-GCM using `ENCRYPTION_SECRET` env var.

---

### 5. Unique Constraint on Phone Number (Data Integrity)

`phoneNumber` on the `User` entity has no unique constraint.
`findByPhone()` could return wrong user if duplicates exist.
Add `@Unique(['phoneNumber'])` to the `User` entity.

---

## Mobile vs Web Differences

| | Mobile (iOS/Android) | Web |
|---|---|---|
| Token storage | Keychain / Keystore | httpOnly cookie (recommended) or memory |
| Token refresh | Silent background refresh | Silent background fetch |
| Telegram OTP | Deep link opens Telegram app | Deep link or QR code |
| Telegram Login Widget | Not applicable | Supported |
| Session persistence | Long-lived (7d refresh) | Based on cookie expiry |

---

## Environment Variables Required

```env
# Server
PORT=4000
NODE_ENV=development

# PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=sso_db
DB_USER=sso_user
DB_PASSWORD=your_password
DB_SSL=false

# Authentik
AUTHENTIK_URL=http://localhost:9000
AUTHENTIK_CLIENT_ID=your_client_id
AUTHENTIK_CLIENT_SECRET=your_client_secret
AUTHENTIK_REDIRECT_URI=http://localhost:4000/auth/callback
AUTHENTIK_API_TOKEN=your_api_token

# JWT
JWT_SECRET=your_jwt_secret_key
ACCESS_TOKEN_EXP=15m
REFRESH_TOKEN_EXP=7d

# Encryption
ENCRYPTION_SECRET=your_32_char_encryption_key

# Telegram Bot (keep for Login Widget)
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_BOT_USERNAME=your_bot_username

# Telegram Gateway (new — replaces bot OTP delivery)
TELEGRAM_GATEWAY_TOKEN=your_gateway_access_token

# OTP Settings
OTP_EXPIRES_MIN=5
OTP_RESEND_COOLDOWN_SEC=60
OTP_MAX_ATTEMPTS=5
OTP_HASH_SECRET=your_otp_hash_secret

# CORS
CORS_ORIGIN=http://localhost:3000,http://localhost:5173
```

---

## Implementation Priority Order

| Priority | Task |
|---|---|
| 1 | Fix database permissions + run migrations |
| 2 | Integrate Telegram Gateway (Option B — replace bot delivery) |
| 3 | Build auth middleware (`userMiddleware.ts`) |
| 4 | Build token refresh endpoint |
| 5 | Build logout endpoint |
| 6 | Fix token encryption (AES-256) |
| 7 | Add unique constraint on `phoneNumber` |
| 8 | Test full login → refresh → logout cycle on mobile + web |
