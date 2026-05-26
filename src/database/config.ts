import { DataSource, DataSourceOptions } from 'typeorm';
import { UserProfile } from '../entities/userProfile';
import { Session } from '../entities/session';
import { AuditLog } from '../entities/auditLog';
import { UserAuthProvider } from '../entities/userAuthProvider';
import { OtpVerification } from '../entities/otpVerification';

export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  maxConnections: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
}

export const getDatabaseConfig = (): DatabaseConfig => ({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME || 'sso_db',
  username: process.env.DB_USER || 'sso_user',
  password: process.env.DB_PASSWORD || 'sso_password',
  ssl: process.env.DB_SSL === 'true',
  maxConnections: parseInt(process.env.DB_MAX_CONNECTIONS || '20'),
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT || '30000'),
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT || '60000'),
});

export const createDataSource = (): DataSource => {
  const dbConfig = getDatabaseConfig();

  const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: dbConfig.host,
    port: dbConfig.port,
    database: dbConfig.database,
    username: dbConfig.username,
    password: dbConfig.password,
    ssl: dbConfig.ssl,
    synchronize: process.env.NODE_ENV !== 'production',
    // logging: process.env.NODE_ENV !== "production",
    entities: [UserProfile, Session, AuditLog, UserAuthProvider, OtpVerification],
    migrations: ['src/database/migrations/*.ts'],
    logging: process.env.TYPEORM_LOGGING === 'true',
    subscribers: [],
    extra: {
      max: dbConfig.maxConnections,
      idleTimeoutMillis: dbConfig.idleTimeoutMillis,
      connectionTimeoutMillis: dbConfig.connectionTimeoutMillis,
    },
  };

  return new DataSource(dataSourceOptions);
};

export const AppDataSource = createDataSource();
