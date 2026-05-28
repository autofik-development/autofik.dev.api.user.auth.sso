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

Update the `.env` file with your Authentik and PostgreSQL credentials:

```env
# Authentik Configuration
AUTHENTIK_URL=http://localhost:9000
AUTHENTIK_CLIENT_ID=your_client_id
AUTHENTIK_CLIENT_SECRET=your_client_secret
AUTHENTIK_REDIRECT_URI=http://localhost:4000/auth/callback
AUTHENTIK_API_TOKEN=your_api_token

# Application Configuration
PORT=4000
NODE_ENV=development

# PostgreSQL Database Configuration
DB_HOST=localhost
DB_PORT=5432
DB_NAME=sso_db
DB_USER=sso_user
DB_PASSWORD=sso_password
DB_SSL=false
DB_MAX_CONNECTIONS=20
DB_IDLE_TIMEOUT=30000
DB_CONNECTION_TIMEOUT=60000

# Telegram Bot Configuration
TELEGRAM_BOT_TOKEN=telegram bot token
TELEGRAM_BOT_USERNAME=telegram bot user name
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

### Flow Overview (Telegram OTP)

1. Request a Telegram link token
2. Confirm the link token from the bot (webhook or client)
3. Request OTP
4. Verify OTP to receive access/refresh tokens
5. Update user profile (optional)

### Endpoints

#### Request Telegram Link Token

```
POST /telegram/link/request
```

**Body:**

```json
{
   "phone": "+628123456789"
}
```

**Response:**

```json
{
   "linkToken": "abc123",
   "expiresAt": "2026-05-28T10:00:00.000Z",
   "botLink": "https://t.me/<bot_username>?start=link_abc123"
}
```

#### Confirm Telegram Link Token

```
POST /telegram/link/confirm
```

**Body:**

```json
{
   "token": "abc123",
   "telegramUserId": "123456",
   "telegramChatId": "987654",
   "telegramUsername": "john_doe"
}
```

**Response:**

```json
{
   "success": true
}
```

#### Request Telegram OTP

```
POST /telegram/otp/request
```

**Body:**

```json
{
   "phone": "+628123456789",
   "telegramChatId": "987654"
}
```

**Response:**

```json
{
   "requestId": "req_123",
   "expiresAt": "2026-05-28T10:05:00.000Z",
   "debugCode": "123456"
}
```

#### Verify Telegram OTP

```
POST /telegram/otp/verify
```

**Body:**

```json
{
   "phone": "+628123456789",
   "code": "123456",
   "requestId": "req_123"
}
```

**Response:**

```json
{
   "isNewUser": false,
   "authentikSub": "authentik-user-id",
   "user": {
      "id": "user_id",
      "profile": {
         "firstName": "John",
         "lastName": "Doe"
      }
   },
   "accessToken": "<access_token>",
   "refreshToken": "<refresh_token>",
   "accessTokenExpiresAt": "2026-05-28T10:35:00.000Z",
   "refreshTokenExpiresAt": "2026-05-29T10:05:00.000Z",
   "sessionId": "session_id"
}
```

#### Request Phone OTP

```
POST /otp/request
```

**Body:**

```json
{
   "phone": "+628123456789"
}
```

**Response:**

```json
{
   "requestId": "req_456",
   "expiresAt": "2026-05-28T10:05:00.000Z",
   "debugCode": "654321"
}
```

#### Verify Phone OTP

```
POST /otp/verify
```

**Body:**

```json
{
   "phone": "+628123456789",
   "code": "654321",
   "requestId": "req_456"
}
```

**Response:**

```json
{
   "isNewUser": true,
   "authentikSub": "authentik-user-id",
   "user": {
      "id": "user_id",
      "profile": {
         "firstName": "John",
         "lastName": "Doe"
      }
   },
   "accessToken": "<access_token>",
   "refreshToken": "<refresh_token>",
   "accessTokenExpiresAt": "2026-05-28T10:35:00.000Z",
   "refreshTokenExpiresAt": "2026-05-29T10:05:00.000Z",
   "sessionId": "session_id"
}
```

#### Update User Profile

```
POST /profile
```

**Body:**

```json
{
   "fullName": "John Doe",
   "gender": "male",
   "avatarUrl": "https://example.com/avatar.png"
}
```

**Response:**

```json
{
   "user": {
      "id": "user_id",
      "profile": {
         "firstName": "John",
         "lastName": "Doe",
         "profileImage": "https://example.com/avatar.png",
         "gender": "male"
      }
   }
}
```

#### Telegram Webhook (Bot)

```
POST /api/telegram/webhook
```

**Notes:**
- Optional header: `x-telegram-bot-api-secret-token`
- Used to confirm link tokens when a user opens the bot deep link

#### Health Check

```
GET /health
```

## Project Structure

```
src/
├── app.ts                          # Express app setup
├── config/                         # Authentik and database configs
├── controller/
│   ├── user/                       # User auth and OTP endpoints
│   └── telegramWebhookController.ts
├── database/                       # Database scripts and config
├── entities/                       # TypeORM entities
├── middleware/                     # Request middleware
├── repositories/                   # Data access layer
├── routers/                        # Route registration (if used)
├── services/                       # Business logic
└── utils/                          # Shared helpers
```

## Database Schema

### UserProfile
- `id`: string (UUID) - Primary key
- `authentikId`: string - Authentik user ID
- `username`: string - Username
- `email`: string - Email address
- `firstName`: string - First name
- `lastName`: string - Last name
- `status`: string - User status (active, inactive, suspended)
- `role`: string - User role (user, admin, moderator)
- `preferences`: json - User preferences
- `lastLoginAt`: Date - Last login timestamp
- `createdAt`: Date - Creation timestamp
- `updatedAt`: Date - Last update timestamp

### Session
- `id`: string (UUID) - Primary key
- `userId`: string - Reference to UserProfile
- `accessToken`: string - JWT access token
- `refreshToken`: string - Refresh token
- `expiresAt`: Date - Token expiration
- `ipAddress`: string - Client IP address
- `userAgent`: string - Client user agent
- `isActive`: boolean - Session active status
- `createdAt`: Date - Creation timestamp
- `updatedAt`: Date - Last update timestamp

### AuditLog
- `id`: string (UUID) - Primary key
- `userId`: string - Reference to UserProfile (nullable)
- `action`: string - Action performed
- `resource`: string - Resource affected
- `resourceId`: string - Resource identifier
- `details`: json - Additional details
- `ipAddress`: string - Client IP address
- `userAgent`: string - Client user agent
- `timestamp`: Date - Event timestamp

## API Response Format

All API responses follow this format:

```typescript
{
  success: boolean;
  user?: User;
  token?: AuthToken;
  message?: string;
  error?: string;
}
```

## Types

### User
- `id`: string - User ID
- `username`: string - Username
- `email`: string - Email address
- `firstName?`: string - First name
- `lastName?`: string - Last name
- `isActive`: boolean - Active status
- `dateJoined`: Date - Registration date

### AuthToken
- `accessToken`: string - JWT access token
- `refreshToken?`: string - Refresh token
- `expiresIn`: number - Token expiration time (seconds)
- `tokenType`: string - Token type (usually "Bearer")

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
