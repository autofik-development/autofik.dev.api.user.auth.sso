import { DataSource, DataSourceOptions } from 'typeorm';
import dotenv from 'dotenv';
import { User } from '../entities/user';
import { UserProfile } from '../entities/userProfile';
import { AuthIdentity } from '../entities/userAuthIdentity';
import { OtpVerification } from '../entities/userVerifyOtp';
import { Vehicle } from '../entities/userVehicle';
import { Device } from '../entities/userDevice';
import { VerifyProfile } from '../entities/userVerifyProfile';
import { VerifyToken } from '../entities/userVerifyToken';
import { MechanicProfile } from '../entities/userMechanicProfile';
import { MechanicSkill } from '../entities/userMechanicSkill';
import { MechanicRate } from '../entities/userMechanicRate';
import { VerifyMechanicProfile } from '../entities/userVerifyMechanicProfile';
import { GarageProfile } from '../entities/userGarageProfile';
import { GarageOperatingHours } from '../entities/userGarageOperatingHours';

dotenv.config();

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
    logging: process.env.DB_LOGGING === 'true',
    entities: [
      User,
      UserProfile,
      AuthIdentity,
      OtpVerification,
      Vehicle,
      Device,
      VerifyProfile,
      VerifyToken,
      MechanicProfile,
      MechanicSkill,
      MechanicRate,
      VerifyMechanicProfile,
      GarageProfile,
      GarageOperatingHours,
    ],
    migrations: ['src/database/migrations/*.ts'],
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
