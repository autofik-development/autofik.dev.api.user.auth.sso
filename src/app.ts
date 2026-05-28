import express, { Express } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { AuthentikClient } from './config/authentikConfigs';
import userRouter from './controller/user';
import telegramWebhookRouter from './controller/telegramWebhookController';
import { AppDataSource } from './database/config';
dotenv.config();

const PORT = process.env.PORT || 4000;

function requireEnvVar(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function startServer() {
  try {
    // Initialize database connection
    await AppDataSource.initialize();
    console.log('📊 Database connection established successfully');

    // Synchronize database schema in development
    if (process.env.NODE_ENV === 'development') {
      await AppDataSource.synchronize();
      console.log('🔄 Database schema synchronized');
    }
    const app: Express = express();
    // Middleware
    app.use(cors());
    app.use(express.json());

    // Initialize Authentik client
    const authentikClient = new AuthentikClient({
      baseUrl: requireEnvVar('AUTHENTIK_URL'),
      clientId: requireEnvVar('AUTHENTIK_CLIENT_ID'),
      clientSecret: requireEnvVar('AUTHENTIK_CLIENT_SECRET'),
      redirectUri: requireEnvVar('AUTHENTIK_REDIRECT_URI'),
      apiToken: process.env.AUTHENTIK_API_TOKEN,
    });

    app.use('/api/user', userRouter);
    app.use('/api', telegramWebhookRouter);
    // Health check endpoint
    app.get('/health', (req, res) => {
      res.json({
        status: 'ok',
        database: AppDataSource.isInitialized ? 'connected' : 'disconnected',
        timestamp: new Date().toISOString(),
      });
    });

    // Start the server
    app.listen(PORT, () => {
      console.log(`🚀 Server is running at http://localhost:${PORT}`);
      console.log(`📊 Database: ${AppDataSource.isInitialized ? 'Connected' : 'Disconnected'}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
