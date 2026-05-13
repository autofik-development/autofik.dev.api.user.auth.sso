import { getDatabaseConfig } from "./config";
import { DataSource } from "typeorm";

async function createDatabase() {
  const dbConfig = getDatabaseConfig();

  const connection = new DataSource({
    type: "postgres",
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || "5432"),
    username: process.env.DB_USER,
    password: String(process.env.DB_PASSWORD || "postgres"),
    database: process.env.DB_NAME, // <-- sso_db
    entities: ["src/entities/*.ts"],
    migrations: ["src/migrations/*.ts"],
    synchronize: false, // ❗ never true in production
  });

  try {
    // ✅ initialize connection FIRST
    await connection.initialize();

    await connection.query(
      `CREATE DATABASE "${dbConfig.database}" WITH OWNER "${dbConfig.username}";`,
    );

    console.log(`✅ Database '${dbConfig.database}' created successfully`);
  } catch (error: any) {
    if (error.code === "42P04") {
      console.log(`⚠️ Database '${dbConfig.database}' already exists`);
    } else {
      console.error("❌ Failed to create database:", error.message);
      process.exit(1);
    }
  } finally {
    // ✅ always close connection
    await connection.destroy();
  }
}

createDatabase();
