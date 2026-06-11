# Authentik SSO REST API

A modern Single Sign-On (SSO) user authentication service built with REST, Express, Authentik, and PostgreSQL.

## Features

- Telegram OTP login flow
- Phone OTP login flow
- Telegram account linking
- User profile updates
- Session management
- Audit logging
- Docker support

## Prerequisites

Before you start, make sure you have:

- Node.js (v18 or higher)
- npm or yarn
- PostgreSQL database (local or remote)
- Authentik instance running (local or remote)
- Authentik OAuth2 Application configured
- Docker and Docker Compose (for containerized deployment)
- Telegram Gateway API token (see [Telegram Gateway Setup](#telegram-gateway-setup))

## Telegram Gateway Setup

OTP delivery uses the [Telegram Gateway API](https://core.telegram.org/gateway/api), which sends a verification code directly to the user's Telegram app by phone number — no bot linking or Telegram account required from you.

### 1. Register for Telegram Gateway

1. Open Telegram and start a chat with [@GatewayBot](https://t.me/GatewayBot)
2. Send `/start` and follow the prompts to register your account
3. Verify your business phone number when requested

### 2. Create an API Token

1. In the [@GatewayBot](https://t.me/GatewayBot) chat, send `/token`
2. Select **Create new token**
3. Choose the verified phone number as the sender
4. Copy the generated token — this is your `TELEGRAM_GATEWAY_TOKEN`

### 3. Top Up Balance (required before sending)

Telegram Gateway charges per message. Top up your balance via the [@GatewayBot](https://t.me/GatewayBot) before going live. During development you can test with the sandbox (no real messages are sent until balance is added).

### 4. Add to Environment

```env
TELEGRAM_GATEWAY_TOKEN=your_telegram_gateway_token_here
# OTP code validity window in seconds (30–3600, default 300)
TELEGRAM_GATEWAY_TTL=300
```

## PostgreSQL Setup

### 1. Install PostgreSQL

**macOS (with Homebrew):**
```bash
brew install postgresql
brew services start postgresql
```

**Ubuntu/Debian:**
```bash
sudo apt update
sudo apt install postgresql postgresql-contrib
sudo systemctl start postgresql
sudo systemctl enable postgresql
```

**Docker:**
```bash
docker run --name postgres-sso -e POSTGRES_DB=sso_db -e POSTGRES_USER=sso_user -e POSTGRES_PASSWORD=sso_password -p 5432:5432 -d postgres:15-alpine
```

### 2. Create Database

```sql
CREATE DATABASE sso_db;
CREATE USER sso_user WITH ENCRYPTED PASSWORD 'sso_password';
GRANT ALL PRIVILEGES ON DATABASE sso_db TO sso_user;
```

## Authentik Setup

### 1. Create OAuth2 Application in Authentik

1. Navigate to your Authentik instance
2. Go to **Applications** → **Create Application**
3. Fill in the following:
   - **Name**: SSO REST API
   - **Slug**: sso-rest-api
   - **Protocol**: OAuth2/OpenID Connect
   - **Client type**: Confidential

4. In the **OAuth2 Provider** settings:
   - **Redirect URIs**: `http://localhost:4000/auth/callback`
   - **Scopes**: Select at least `openid`, `profile`, `email`
   - **Authentication Flow**: Password-based authentication

5. Save and note down:
   - **Client ID**
   - **Client Secret**

### 2. Environment Configuration

Create a `.env` file in the root directory:

```bash
cp .env.example .env
```

Update the `.env` file with your credentials:

```env
# Server
PORT=4000
NODE_ENV=development

# PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=sso_db
DB_USER=sso_user
DB_PASSWORD=sso_password
DB_SSL=false
DB_MAX_CONNECTIONS=20
DB_IDLE_TIMEOUT=30000
DB_CONNECTION_TIMEOUT=60000

# Authentik SSO
AUTHENTIK_URL=http://localhost:9000
AUTHENTIK_CLIENT_ID=your_client_id
AUTHENTIK_CLIENT_SECRET=your_client_secret
AUTHENTIK_REDIRECT_URI=http://localhost:4000/auth/callback
AUTHENTIK_API_TOKEN=your_api_token

# Telegram Gateway OTP (https://gateway.telegram.org)
TELEGRAM_GATEWAY_TOKEN=your_telegram_gateway_token_here
TELEGRAM_GATEWAY_TTL=300

# JWT Session Tokens
JWT_SECRET=your_jwt_secret_key_here
ACCESS_TOKEN_EXP=15m
REFRESH_TOKEN_EXP=7d

# CORS
CORS_ORIGIN=http://localhost:3000,http://localhost:5173
```

## Installation

```bash
npm install
```

## Database Setup

### Create Database Schema

```bash
npm run db:create
```

### Run Migrations

```bash
npm run db:migrate
```

### Seed Initial Data (Optional)

```bash
npm run db:seed
```

## Running the Server

### Development Mode

```bash
npm run dev
```

### Production Build

```bash
npm run build
npm start
```

The server will start at `http://localhost:4000`
Local API base: `http://localhost:4000/api/user/{feature}`

## Docker Deployment

### Using Docker Compose

1. **Clone the repository and navigate to the project directory**

2. **Create environment file:**
   ```bash
   cp .env.example .env
   ```
   Update the `.env` file with your configuration.

3. **Build and run with Docker Compose:**
   ```bash
   docker-compose up --build
   ```

4. **Access the services:**
   - API: http://localhost:4000
   - Authentik: http://localhost:9000

### Docker Commands

```bash
# Build the application
docker-compose build

# Start all services
docker-compose up -d

# View logs
docker-compose logs -f sso-api

# Stop services
docker-compose down

# Rebuild and restart
docker-compose up --build --force-recreate
```

## Environments and Base URLs

All user endpoints are mounted under `/api/user` in the service. When deployed behind the gateway, use `/api/v1/user` as the base.

- Testing: `https://sso.testing.autofik.com/api/v1/user/{feature}`
- Master: `https://sso.master.autofik.com/api/v1/user/{feature}`
- Production: `https://sso.autofik.com/api/v1/user/{feature}`
- Local: `http://localhost:4000/api/user/{feature}`

## REST API Documentation

### Headers

```
Content-Type: application/json
Authorization: Bearer <access_token>
```

### Flow Overview (Telegram Gateway OTP)

OTP delivery is handled by the [Telegram Gateway API](https://core.telegram.org/gateway/api),
which sends a one-time 6-digit verification code directly to the user's Telegram app for a
given phone number — no bot linking or Telegram account setup is required on your end.

```
Client                          API Server                  Telegram Gateway
  |                                 |                               |
  |-- POST /telegram/otp/request -->|                               |
  |                                 |-- sendVerificationMessage --->|
  |                                 |<-- { request_id } ------------|
  |<-- { requestId, expiresAt } ----|                               |
  |                                 |               [OTP sent to user's Telegram app]
  |                                 |                               |
  |-- POST /telegram/otp/verify --->|                               |
  |   { phone, code, requestId }    |-- checkVerificationStatus --->|
  |                                 |<-- { code_valid } ------------|
  |                                 | [create/find user in DB]      |
  |<-- { accessToken, ... } --------|                               |
```

**Happy path:**
1. Call `POST /telegram/otp/request` with the user's phone number
2. The user receives a 6-digit code in their Telegram app
3. Call `POST /telegram/otp/verify` with the code — receive access/refresh tokens
4. Use `accessToken` as `Authorization: Bearer <token>` for authenticated endpoints
5. Call `POST /token/refresh` before the access token expires (default 15 min)

### Endpoints

#### Request OTP

`POST /api/user/telegram/otp/request`

Sends a 6-digit OTP to the user's Telegram app. The code is valid for `TELEGRAM_GATEWAY_TTL` seconds (default 300 s / 5 min).

**Request body:**

```json
{
  "phone": "+628123456789"
}
```

> Phone must be in **E.164 format** — leading `+`, country code, then number (e.g. `+628123456789`, `+15551234567`).

**Response `200`:**

```json
{
  "requestId": "5e4b...a9c",
  "expiresAt": "2026-06-11T10:05:00.000Z"
}
```

Save `requestId` — you must pass it back in the verify step.

**Error responses:**

| Status | Code | Reason |
|--------|------|--------|
| `400` | `INVALID_PHONE` | Phone is missing or not in E.164 format |
| `502` | `TELEGRAM_GATEWAY_ERROR` | Telegram Gateway rejected the request (e.g. invalid phone, insufficient balance) |

---

#### Verify OTP

`POST /api/user/telegram/otp/verify`

Verifies the code the user received. On success, creates a new user account if this is their first login, then issues a session token pair.

**Request body:**

```json
{
  "phone": "+628123456789",
  "code": "123456",
  "requestId": "5e4b...a9c",
  "deviceId": "client-generated-uuid"
}
```

| Field | Required | Notes |
|-------|----------|-------|
| `phone` | yes | Same number used in the request step |
| `code` | yes | 6-digit code from Telegram |
| `requestId` | yes | Value returned by the request step |
| `deviceId` | no | Stable client-side device ID. Omit to auto-generate (new session each time) |

**Response `200`:**

```json
{
  "isNewUser": true,
  "authentikSub": "",
  "user": {
    "id": "uuid",
    "phoneNumber": "+628123456789",
    "profile": null
  },
  "accessToken": "<jwt>",
  "refreshToken": "<opaque-token>",
  "accessTokenExpiresAt": "2026-06-11T10:20:00.000Z",
  "refreshTokenExpiresAt": "2026-06-18T10:05:00.000Z",
  "sessionId": "uuid"
}
```

| Field | Notes |
|-------|-------|
| `isNewUser` | `true` on first login, `false` on subsequent logins |
| `accessToken` | Short-lived JWT (default 15 min). Include as `Authorization: Bearer <token>` |
| `refreshToken` | Long-lived opaque token (default 7 days). Store securely; exchange via `/token/refresh` |
| `sessionId` | ID of the `verify_token` record. Use to identify the session server-side |

**Error responses:**

| Status | Code | Reason |
|--------|------|--------|
| `400` | `INVALID_PHONE` | Phone missing or not E.164 |
| `400` | `INVALID_OTP` | Code is wrong, already used, or expired |
| `502` | `TELEGRAM_GATEWAY_ERROR` | Gateway returned an error while checking the code |

---

#### Refresh Tokens

`POST /api/user/token/refresh`

Exchanges a valid refresh token for a new access/refresh token pair. The old refresh token is invalidated.

**Request body:**

```json
{
  "refreshToken": "<opaque-token>"
}
```

**Response `200`:**

```json
{
  "accessToken": "<jwt>",
  "refreshToken": "<opaque-token>",
  "accessTokenExpiresAt": "2026-06-11T10:35:00.000Z",
  "refreshTokenExpiresAt": "2026-06-18T10:05:00.000Z",
  "sessionId": "uuid"
}
```

**Error responses:**

| Status | Code | Reason |
|--------|------|--------|
| `400` | — | `refreshToken` field missing from body |
| `401` | `INVALID_TOKEN` | Token not found, already used, or revoked |

---

#### Update User Profile

`POST /api/user/profile`

**Headers:** `Authorization: Bearer <access_token>`

All fields are optional. Only provided fields are updated.

**Request body:**

```json
{
  "username": "john_doe",
  "gender": "male",
  "dob": "1990-01-01",
  "profileImage": "https://example.com/avatar.png"
}
```

| Field | Type | Values |
|-------|------|--------|
| `username` | string | Any string |
| `gender` | string | `male`, `female`, `other` |
| `dob` | string | ISO 8601 date (`YYYY-MM-DD`) |
| `profileImage` | string | URL to avatar |

**Response `200`:**

```json
{
  "user": {
    "id": "uuid",
    "phoneNumber": "+628123456789",
    "profile": {
      "username": "john_doe",
      "profileImage": "https://example.com/avatar.png",
      "gender": "male",
      "dob": "1990-01-01T00:00:00.000Z"
    }
  }
}
```

**Error responses:**

| Status | Code | Reason |
|--------|------|--------|
| `401` | `INVALID_TOKEN` | Missing or invalid `Authorization` header |

---

#### Health Check

`GET /health`

**Response `200`:**

```json
{
  "status": "ok",
  "database": "connected",
  "timestamp": "2026-06-11T10:00:00.000Z"
}
```

---

### Testing with Postman

A ready-to-use Postman collection is included at `postman/telegram-gateway-auth.postman_collection.json`.

**Import steps:**
1. Open Postman → **Import** → select the file
2. Set the `baseUrl` collection variable to your server (default: `http://localhost:4000`)
3. Set `phone` to a real phone number linked to a Telegram account
4. Run requests in order: **Health Check → Request OTP → Verify OTP → Update Profile → Refresh Token**

The collection auto-captures `requestId`, `accessToken`, `refreshToken`, and `userId` from responses so later requests work without manual copy-paste.

## Project Structure

```
src/
├── app.ts                          # Express app setup
├── config/                         # Authentik and database configs
├── controller/
│   ├── user/                       # User auth and OTP endpoints
├── database/                       # Database scripts and config
├── entities/                       # TypeORM entities
├── middleware/                     # Request middleware
├── repositories/                   # Data access layer
├── routers/                        # Route registration (if used)
├── services/                       # Business logic
└── utils/                          # Shared helpers
```

## Database Schema

Entities relevant to the auth/Telegram gateway flow (see `src/entities/`):

### users
- `id`: uuid - Primary key
- `authentikUserId`: string - Authentik user ID (nullable)
- `role`: enum (`user`, `admin`, `mechanic`, `garage`)
- `phoneNumber`: string - E.164 phone number
- `loginType`: enum (`telegram`, `facebook`, `phone`, `email`)
- `userStatus`: enum (`active`, `pending`, `suspended`)
- `lastLogin`: Date

### user_profiles
- `id`: uuid - Primary key
- `userId`: uuid - Reference to `users`
- `username`: string (nullable)
- `profileImage`: string (nullable)
- `gender`: enum (`male`, `female`, `other`)
- `dob`: date (nullable)

### auth_identities
- `id`: uuid - Primary key
- `userId`: uuid - Reference to `users`
- `provider`: enum (`telegram`, `facebook`, `phone`)
- `providerUserId`: string - For Telegram Gateway logins this is the verified phone number
- `providerUsername`: string (nullable)

### verify_otp
- `id`: uuid - Primary key
- `userId`: uuid (nullable until the OTP is linked to a user)
- `channel`: enum (`otp_telegram`, `otp_sms`)
- `verified`: boolean
- `otpToken`: string - Telegram Gateway `request_id`
- `otpTokenExp`: Date

### devices
- `id`: uuid - Primary key
- `userId`: uuid - Reference to `users`
- `clientDeviceId`: string - Client-supplied device identifier
- `userAgent`, `lastIp`, `lastSeen`, `status` (`active`, `revoked`)

### verify_token
- `id`: uuid - Primary key (used as `sessionId`)
- `userId`, `deviceId`: uuid - References to `users` / `devices`
- `otpVerify`: boolean - Whether the device has completed OTP login
- `profileVerify`: boolean - Whether the user has completed profile setup
- `status`: enum (`success`, `unauth`)
- `refreshToken`: string - SHA-256 hash of the issued refresh token

## Error Handling

The API returns meaningful error messages in the `error` field:

```json
{
  "success": false,
  "error": "Invalid username or password",
  "message": "Login failed"
}
```

## Security Considerations

1. **Environment Variables**: Never commit `.env` files. Use `.env.example` as a template.
2. **HTTPS**: Use HTTPS in production
3. **Token Storage**: Store tokens securely in your client (httpOnly cookies recommended)
4. **CORS**: Configure CORS properly for your frontend domain
5. **Rate Limiting**: Consider adding rate limiting middleware in production
6. **Database Security**:
   - Use strong passwords for database users
   - Enable SSL connections in production (`DB_SSL=true`)
   - Regularly backup your database
   - Monitor database access logs
7. **Audit Logging**: All authentication events are logged for security monitoring
8. **Session Management**: Sessions expire automatically and can be invalidated on logout

## Troubleshooting

### Connection Refused
- Ensure Authentik is running and accessible at the configured URL
- Check firewall settings

### Invalid Client ID/Secret
- Verify credentials in Authentik application settings
- Ensure the OAuth2 Application is active

### Token Validation Fails
- Confirm the token hasn't expired
- Check token format (should be "Bearer <token>")

### Database Connection Issues
- Verify PostgreSQL is running and accessible
- Check database credentials in `.env` file
- Ensure database exists: `npm run db:create`
- Run migrations: `npm run db:migrate`

### Docker Issues
- Ensure Docker and Docker Compose are installed
- Check that ports 4000, 9000, 5432 are not in use
- View container logs: `docker-compose logs`
- Clean rebuild: `docker-compose down && docker-compose up --build`

### Migration Errors
- Ensure database schema is up to date: `npm run db:migrate`
- Check database permissions for the configured user
- Verify PostgreSQL version compatibility (15+ recommended)

## License

ISC
