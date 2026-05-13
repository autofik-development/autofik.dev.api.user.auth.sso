# Quick Start Guide

## 1. Prerequisites
- Node.js >= 18
- Authentik running (local or remote)

## 2. Initial Setup

### Step 1: Install dependencies
```bash
npm install
```

### Step 2: Configure Authentik
1. Open your Authentik admin panel
2. Create a new OAuth2/OpenID Connect Application:
   - Name: SSO GraphQL API
   - Slug: sso-graphql-api
   - Redirect URIs: http://localhost:4000/auth/callback
3. Create an OAuth2 Provider for the application
4. Copy the **Client ID** and **Client Secret**

### Step 3: Environment Setup
```bash
cp .env.example .env
```

Edit `.env` with your Authentik credentials:
```env
AUTHENTIK_URL=http://localhost:9000
AUTHENTIK_CLIENT_ID=your_client_id_here
AUTHENTIK_CLIENT_SECRET=your_client_secret_here
PORT=4000
```

### Step 4: Start the server
```bash
npm run dev
```

You should see:
```
🚀 Server is running at http://localhost:4000
📡 GraphQL Playground available at http://localhost:4000/graphql
```

## 3. Test the API

Open [http://localhost:4000/graphql](http://localhost:4000/graphql) in your browser

### Register a new user
```graphql
mutation {
  register(input: {
    username: "testuser"
    email: "test@example.com"
    password: "TestPassword123!"
    firstName: "Test"
    lastName: "User"
  }) {
    success
    message
    error
    user {
      id
      username
      email
    }
    token {
      accessToken
      expiresIn
    }
  }
}
```

### Login
```graphql
mutation {
  login(input: {
    username: "testuser"
    password: "TestPassword123!"
  }) {
    success
    user {
      username
      email
    }
    token {
      accessToken
      refreshToken
      expiresIn
    }
  }
}
```

### Get Current User
```graphql
query {
  getCurrentUser(accessToken: "your_access_token_here") {
    sub
    email
    name
    email_verified
  }
}
```

## 4. Common Issues

**Connection Refused**
- Ensure Authentik is running at the URL specified in `.env`
- Check firewall and port availability

**Invalid Client ID/Secret**
- Verify credentials in Authentik admin panel
- Ensure the application is active

**Port Already in Use**
- Change PORT in `.env` to another available port
- Or kill the process using port 4000

## 5. Next Steps

- Add database persistence
- Implement JWT middleware for protected routes
- Add rate limiting
- Set up production deployment
- Add comprehensive testing

## 6. Documentation

For detailed API documentation, see [README.md](./README.md)
