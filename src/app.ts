import 'reflect-metadata';
import express, { Express } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { userRouter, webhookRouter } from './routers';
import { AppDataSource } from './database/config';
dotenv.config();

process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught Exception:', err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled Rejection:', reason);
  process.exit(1);
});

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

    // Validate Redis env var at startup (used lazily by OtpService)
    requireEnvVar('REDIS_URL');

    // Validate Authentik env vars at startup (used lazily by AuthentikService)
    requireEnvVar('AUTHENTIK_URL');
    requireEnvVar('AUTHENTIK_CLIENT_ID');
    requireEnvVar('AUTHENTIK_CLIENT_SECRET');
    requireEnvVar('AUTHENTIK_REDIRECT_URI');
    requireEnvVar('AUTHENTIK_API_TOKEN');

    app.use('/api/user', userRouter);
    app.use('/webhook', webhookRouter);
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
