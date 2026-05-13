import "reflect-metadata";
import express, { Express } from "express";
import cors from "cors";
import { ApolloServer } from "@apollo/server";
import { expressMiddleware } from "@as-integrations/express5";
import { buildSchema } from "type-graphql";
import dotenv from "dotenv";
import { AuthentikClient } from "./config/authentik";
import { AppDataSource } from "./database/config";
import { UserService } from "./services/UserService";
import { SessionService } from "./services/SessionService";
import { AuditLogService } from "./services/AuditLogService";
import { AuthResolver } from "./graphql/resolvers/auth.resolver";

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
    console.log("📊 Database connection established successfully");

    // Synchronize database schema in development
    if (process.env.NODE_ENV === "development") {
      await AppDataSource.synchronize();
      console.log("🔄 Database schema synchronized");
    }

    // Initialize services
    const userService = new UserService();
    const sessionService = new SessionService();
    const auditLogService = new AuditLogService();

    const app: Express = express();

    // Middleware
    app.use(cors());
    app.use(express.json());

    // Initialize Authentik client
    const authentikClient = new AuthentikClient({
      baseUrl: requireEnvVar("AUTHENTIK_URL"),
      clientId: requireEnvVar("AUTHENTIK_CLIENT_ID"),
      clientSecret: requireEnvVar("AUTHENTIK_CLIENT_SECRET"),
      redirectUri: requireEnvVar("AUTHENTIK_REDIRECT_URI"),
      apiToken: process.env.AUTHENTIK_API_TOKEN,
    });

    // Build GraphQL schema
    const schema = await buildSchema({
      resolvers: [AuthResolver],
      container: {
        get: (type) => {
          if (type === AuthResolver) {
            return new AuthResolver(
              authentikClient,
              userService,
              sessionService,
              auditLogService,
            );
          }
        },
      },
    });
  
    // Create Apollo Server
    const server = new ApolloServer({
      schema,
    });

    // Start Apollo Server
    await server.start();

    // Apply Apollo middleware
    app.use(
      "/graphql",
      expressMiddleware(server, {
        context: async ({ req }) => {
          // Extract token from headers
          const token = req.headers.authorization?.split("Bearer ")[1];
          return {
            token,
            req,
            userService,
            sessionService,
            auditLogService,
          };
        },
      }),
    );

    // Health check endpoint
    app.get("/health", (req, res) => {
      res.json({
        status: "ok",
        database: AppDataSource.isInitialized ? "connected" : "disconnected",
        timestamp: new Date().toISOString(),
      });
    });

    // Start the server
    app.listen(PORT, () => {
      console.log(`🚀 Server is running at http://localhost:${PORT}`);
      console.log(
        `📡 GraphQL Playground available at http://localhost:${PORT}/graphql`,
      );
      console.log(
        `📊 Database: ${AppDataSource.isInitialized ? "Connected" : "Disconnected"}`,
      );
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

startServer();
