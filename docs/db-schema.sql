-- =============================================================
-- autofik.dev.api.user.auth.sso — PostgreSQL Schema
-- =============================================================

-- ---------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------

CREATE TYPE user_role AS ENUM ('user', 'admin', 'mechanic', 'garage');
CREATE TYPE user_status AS ENUM ('active', 'pending', 'suspended');
CREATE TYPE login_type AS ENUM ('telegram', 'facebook', 'phone', 'email');
CREATE TYPE auth_provider AS ENUM ('telegram', 'facebook', 'phone');
CREATE TYPE user_gender AS ENUM ('male', 'female', 'other');
CREATE TYPE device_status AS ENUM ('active', 'revoked');
CREATE TYPE otp_channel AS ENUM ('otp_telegram', 'otp_sms');
CREATE TYPE token_status AS ENUM ('success', 'unauth');
CREATE TYPE verification_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE fuel_type AS ENUM ('petrol', 'diesel', 'hybrid', 'electric');

-- ---------------------------------------------------------------
-- users
-- ---------------------------------------------------------------

CREATE TABLE users (
  id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  authentik_user_id VARCHAR(255)  UNIQUE,
  role              user_role     NOT NULL DEFAULT 'user',
  phone_number      VARCHAR(20),
  login_type        login_type    NOT NULL DEFAULT 'telegram',
  referral_code     VARCHAR(50),
  user_status       user_status   NOT NULL DEFAULT 'pending',
  last_login        TIMESTAMP,
  created_at        TIMESTAMP     NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMP     NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------
-- user_profiles
-- ---------------------------------------------------------------

CREATE TABLE user_profiles (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  username      VARCHAR,
  profile_image TEXT,
  gender        user_gender,
  dob           DATE,
  created_at    TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMP   NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------
-- auth_identities
-- ---------------------------------------------------------------

CREATE TABLE auth_identities (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider           auth_provider NOT NULL,
  provider_user_id   VARCHAR(255),
  provider_username  VARCHAR,
  created_at         TIMESTAMP     NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMP     NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_auth_identities_user_id             ON auth_identities(user_id);
CREATE INDEX idx_auth_identities_provider_user_id    ON auth_identities(provider, provider_user_id);

-- ---------------------------------------------------------------
-- devices
-- ---------------------------------------------------------------

CREATE TABLE devices (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_device_id VARCHAR(255)  NOT NULL,
  user_agent       TEXT,
  last_ip          INET,
  status           device_status NOT NULL DEFAULT 'active',
  last_seen        TIMESTAMP,
  created_at       TIMESTAMP     NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMP     NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_devices_user_id          ON devices(user_id);
CREATE INDEX idx_devices_client_device_id ON devices(client_device_id);

-- ---------------------------------------------------------------
-- vehicles
-- ---------------------------------------------------------------

CREATE TABLE vehicles (
  id             UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  car_brand      TEXT,
  car_model      TEXT,
  car_model_year TEXT,
  fuel_type      fuel_type,
  license_plate  TEXT,
  image          TEXT,
  is_active      BOOLEAN   NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_vehicles_user_id ON vehicles(user_id);

-- ---------------------------------------------------------------
-- verify_otp
-- ---------------------------------------------------------------

CREATE TABLE verify_otp (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        REFERENCES users(id) ON DELETE CASCADE,
  channel       otp_channel,
  verified      BOOLEAN     NOT NULL DEFAULT FALSE,
  otp_token     TEXT,
  otp_token_exp TIMESTAMP,
  created_at    TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMP   NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_verify_otp_user_id   ON verify_otp(user_id);
CREATE INDEX idx_verify_otp_otp_token ON verify_otp(otp_token);

-- ---------------------------------------------------------------
-- verify_token
-- ---------------------------------------------------------------

CREATE TABLE verify_token (
  id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id       UUID         NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  otp_verify      BOOLEAN      NOT NULL DEFAULT FALSE,
  profile_verify  BOOLEAN      NOT NULL DEFAULT FALSE,
  status          token_status NOT NULL DEFAULT 'unauth',
  refresh_token   TEXT,
  created_at      TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMP    NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_verify_token_user_id       ON verify_token(user_id);
CREATE INDEX idx_verify_token_device_id     ON verify_token(device_id);
CREATE INDEX idx_verify_token_refresh_token ON verify_token(refresh_token);

-- ---------------------------------------------------------------
-- verify_profile
-- ---------------------------------------------------------------

CREATE TABLE verify_profile (
  id              UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_profile_id UUID      NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  verified        BOOLEAN   NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_verify_profile_user_id         ON verify_profile(user_id);
CREATE INDEX idx_verify_profile_user_profile_id ON verify_profile(user_profile_id);

-- ---------------------------------------------------------------
-- mechanic_profiles
-- ---------------------------------------------------------------

CREATE TABLE mechanic_profiles (
  id                     UUID                NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                UUID                NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name              VARCHAR(30)         NOT NULL,
  phone_number           VARCHAR(20),
  email                  VARCHAR(30),
  skill                  TEXT,
  vehicle_specialization TEXT,
  experience_years       INT,
  service_radius_km      INT,
  available_status       BOOLEAN             NOT NULL DEFAULT FALSE,
  verification_status    verification_status NOT NULL DEFAULT 'pending',
  created_at             TIMESTAMP           NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMP           NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_mechanic_profiles_user_id             ON mechanic_profiles(user_id);
CREATE INDEX idx_mechanic_profiles_verification_status ON mechanic_profiles(verification_status);

-- ---------------------------------------------------------------
-- garage_profiles
-- ---------------------------------------------------------------

CREATE TABLE garage_profiles (
  id                     UUID                NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                UUID                NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  garage_name            VARCHAR(255)        NOT NULL,
  garage_phone_number    VARCHAR(30),
  garage_email           VARCHAR(50),
  owner_full_name        VARCHAR(255),
  owner_phone_number     VARCHAR(255),
  owner_email            VARCHAR(255),
  address                TEXT,
  latitude               DECIMAL(10, 8),
  longitude              DECIMAL(11, 8),
  skill                  TEXT,
  vehicle_specialization TEXT,
  business_license_url   TEXT,
  verification_status    verification_status NOT NULL DEFAULT 'pending',
  created_at             TIMESTAMP           NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMP           NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_garage_profiles_user_id             ON garage_profiles(user_id);
CREATE INDEX idx_garage_profiles_verification_status ON garage_profiles(verification_status);
CREATE INDEX idx_garage_profiles_lat_lng             ON garage_profiles(latitude, longitude);

-- ---------------------------------------------------------------
-- garage_operating_hours
-- ---------------------------------------------------------------

CREATE TABLE garage_operating_hours (
  id           UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  garage_id    UUID      NOT NULL REFERENCES garage_profiles(id) ON DELETE CASCADE,
  day_of_week  SMALLINT  NOT NULL,
  is_open      BOOLEAN   NOT NULL DEFAULT TRUE,
  open_time    TIME,
  close_time   TIME,
  created_at   TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMP NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_garage_operating_hours_garage_day UNIQUE (garage_id, day_of_week),
  CONSTRAINT chk_garage_operating_hours_day_of_week CHECK (day_of_week BETWEEN 1 AND 7)
);

CREATE INDEX idx_garage_operating_hours_garage_id ON garage_operating_hours(garage_id);

-- ---------------------------------------------------------------
-- deleted_users
-- What is kept after an account is deleted. No foreign key to users on
-- purpose. There is no migration tooling: create this by hand in production.
-- ---------------------------------------------------------------

CREATE TABLE deleted_users (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uuid          UUID          NOT NULL,
  user_id            VARCHAR(8),
  phone_number       VARCHAR(20),
  username           VARCHAR(100),
  reason             VARCHAR(500)  NOT NULL,
  account_created_at TIMESTAMPTZ   NOT NULL,
  deleted_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
