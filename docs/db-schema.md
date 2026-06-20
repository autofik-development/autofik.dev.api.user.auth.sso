# Database Schema

PostgreSQL database for `autofik.dev.api.user.auth.sso`. All primary keys are UUID v4. All tables include `created_at` and `updated_at` timestamps managed by TypeORM.

---

## ERD (relationships)

```
users
 ├── 1:1 → user_profiles
 ├── 1:1 → mechanic_profiles
 ├── 1:1 → garage_profiles
 │            └── 1:N → garage_operating_hours
 ├── 1:N → auth_identities
 ├── 1:N → devices
 │            └── 1:N → verify_token (via device_id)
 ├── 1:N → vehicles
 ├── 1:N → verify_otp
 ├── 1:N → verify_token
 └── 1:N → verify_profile → user_profiles
```

---

## Tables

### `users`

Core identity record. Every authenticated user has one row here.

| Column            | Type                                         | Nullable | Default    | Notes                              |
|-------------------|----------------------------------------------|----------|------------|------------------------------------|
| `id`              | uuid                                         | NO       | gen_uuid() | PK                                 |
| `authentik_user_id` | varchar(255)                               | YES      |            | FK to Authentik IdP, unique        |
| `role`            | enum(`user`,`admin`,`mechanic`,`garage`)     | NO       | `user`     |                                    |
| `phone_number`    | varchar(20)                                  | YES      |            |                                    |
| `login_type`      | enum(`telegram`,`facebook`,`phone`,`email`)  | NO       | `telegram` |                                    |
| `referral_code`   | varchar(50)                                  | YES      |            |                                    |
| `user_status`     | enum(`active`,`pending`,`suspended`)         | NO       | `pending`  |                                    |
| `last_login`      | timestamp                                    | YES      |            |                                    |
| `created_at`      | timestamp                                    | NO       | now()      |                                    |
| `updated_at`      | timestamp                                    | NO       | now()      |                                    |

---

### `user_profiles`

Display / personal details for a user (1-to-1).

| Column          | Type                              | Nullable | Default | Notes              |
|-----------------|-----------------------------------|----------|---------|--------------------|
| `id`            | uuid                              | NO       |         | PK                 |
| `user_id`       | uuid                              | NO       |         | FK → `users.id` CASCADE |
| `username`      | varchar                           | YES      |         |                    |
| `profile_image` | text                              | YES      |         | URL or base64      |
| `gender`        | enum(`male`,`female`,`other`)     | YES      |         |                    |
| `dob`           | date                              | YES      |         |                    |
| `created_at`    | timestamp                         | NO       | now()   |                    |
| `updated_at`    | timestamp                         | NO       | now()   |                    |

---

### `auth_identities`

Third-party provider link records. A user can have multiple identities (e.g., Telegram + Facebook).

| Column             | Type                                  | Nullable | Default | Notes                            |
|--------------------|---------------------------------------|----------|---------|----------------------------------|
| `id`               | uuid                                  | NO       |         | PK                               |
| `user_id`          | uuid                                  | NO       |         | FK → `users.id` CASCADE          |
| `provider`         | enum(`telegram`,`facebook`,`phone`)   | NO       |         |                                  |
| `provider_user_id` | varchar(255)                          | YES      |         |                                  |
| `provider_username`| varchar                               | YES      |         |                                  |
| `created_at`       | timestamp                             | NO       | now()   |                                  |
| `updated_at`       | timestamp                             | NO       | now()   |                                  |

**Indexes:** composite index on `(provider, provider_user_id)`.

---

### `devices`

Registered client devices. Used to scope sessions and tokens.

| Column            | Type                          | Nullable | Default  | Notes                      |
|-------------------|-------------------------------|----------|----------|----------------------------|
| `id`              | uuid                          | NO       |          | PK                         |
| `user_id`         | uuid                          | NO       |          | FK → `users.id` CASCADE    |
| `client_device_id`| varchar(255)                  | NO       |          | Device fingerprint from client |
| `user_agent`      | text                          | YES      |          |                            |
| `last_ip`         | inet                          | YES      |          |                            |
| `status`          | enum(`active`,`revoked`)      | NO       | `active` |                            |
| `last_seen`       | timestamp                     | YES      |          |                            |
| `created_at`      | timestamp                     | NO       | now()    |                            |
| `updated_at`      | timestamp                     | NO       | now()    |                            |

**Indexes:** `user_id`, `client_device_id`.

---

### `vehicles`

Vehicles linked to a user account.

| Column          | Type                                          | Nullable | Default | Notes                   |
|-----------------|-----------------------------------------------|----------|---------|-------------------------|
| `id`            | uuid                                          | NO       |         | PK                      |
| `user_id`       | uuid                                          | NO       |         | FK → `users.id` CASCADE |
| `car_brand`     | text                                          | YES      |         |                         |
| `car_model`     | text                                          | YES      |         |                         |
| `car_model_year`| text                                          | YES      |         |                         |
| `fuel_type`     | enum(`petrol`,`diesel`,`hybrid`,`electric`)   | YES      |         |                         |
| `created_at`    | timestamp                                     | NO       | now()   |                         |
| `updated_at`    | timestamp                                     | NO       | now()   |                         |

**Indexes:** `user_id`.

---

### `verify_otp`

OTP records used during phone/Telegram login.

| Column         | Type                               | Nullable | Default | Notes                        |
|----------------|------------------------------------|----------|---------|------------------------------|
| `id`           | uuid                               | NO       |         | PK                           |
| `user_id`      | uuid                               | YES      |         | FK → `users.id` CASCADE      |
| `channel`      | enum(`otp_telegram`,`otp_sms`)     | YES      |         | Delivery channel             |
| `verified`     | boolean                            | NO       | `false` |                              |
| `otp_token`    | text                               | YES      |         | Hashed OTP value             |
| `otp_token_exp`| timestamp                          | YES      |         | Expiry time                  |
| `created_at`   | timestamp                          | NO       | now()   |                              |
| `updated_at`   | timestamp                          | NO       | now()   |                              |

**Indexes:** `user_id`, `otp_token`.

---

### `verify_token`

Session/refresh token records, scoped per user + device.

| Column           | Type                          | Nullable | Default    | Notes                      |
|------------------|-------------------------------|----------|------------|----------------------------|
| `id`             | uuid                          | NO       |            | PK                         |
| `user_id`        | uuid                          | NO       |            | FK → `users.id` CASCADE    |
| `device_id`      | uuid                          | NO       |            | FK → `devices.id` CASCADE  |
| `otp_verify`     | boolean                       | NO       | `false`    | OTP step completed         |
| `profile_verify` | boolean                       | NO       | `false`    | Profile step completed     |
| `status`         | enum(`success`,`unauth`)      | NO       | `unauth`   |                            |
| `refresh_token`  | text                          | YES      |            | Hashed refresh token       |
| `created_at`     | timestamp                     | NO       | now()      |                            |
| `updated_at`     | timestamp                     | NO       | now()      |                            |

**Indexes:** `user_id`, `device_id`, `refresh_token`.

---

### `verify_profile`

Tracks whether a user's profile snapshot has been verified.

| Column            | Type      | Nullable | Default | Notes                           |
|-------------------|-----------|----------|---------|---------------------------------|
| `id`              | uuid      | NO       |         | PK                              |
| `user_id`         | uuid      | NO       |         | FK → `users.id` CASCADE         |
| `user_profile_id` | uuid      | NO       |         | FK → `user_profiles.id` CASCADE |
| `verified`        | boolean   | NO       | `false` |                                 |
| `created_at`      | timestamp | NO       | now()   |                                 |

**Indexes:** `user_id`, `user_profile_id`.

---

### `mechanic_profiles`

Extended profile for users with the `mechanic` role.

| Column                  | Type                                       | Nullable | Default   | Notes                      |
|-------------------------|--------------------------------------------|----------|-----------|----------------------------|
| `id`                    | uuid                                       | NO       |           | PK                         |
| `user_id`               | uuid                                       | NO       |           | FK → `users.id` CASCADE    |
| `full_name`             | varchar(30)                                | NO       |           |                            |
| `phone_number`          | varchar(20)                                | YES      |           |                            |
| `email`                 | varchar(30)                                | YES      |           |                            |
| `skill`                 | text                                       | YES      |           | Comma-separated or JSON    |
| `vehicle_specialization`| text                                       | YES      |           |                            |
| `experience_years`      | int                                        | YES      |           |                            |
| `service_radius_km`     | int                                        | YES      |           |                            |
| `available_status`      | boolean                                    | NO       | `false`   |                            |
| `verification_status`   | enum(`pending`,`approved`,`rejected`)      | NO       | `pending` |                            |
| `created_at`            | timestamp                                  | NO       | now()     |                            |
| `updated_at`            | timestamp                                  | NO       | now()     |                            |

**Indexes:** `user_id`, `verification_status`.

---

### `garage_profiles`

Extended profile for users with the `garage` role.

| Column                  | Type                                  | Nullable | Default   | Notes                   |
|-------------------------|---------------------------------------|----------|-----------|-------------------------|
| `id`                    | uuid                                  | NO       |           | PK                      |
| `user_id`               | uuid                                  | NO       |           | FK → `users.id` CASCADE |
| `garage_name`           | varchar(255)                          | NO       |           |                         |
| `garage_phone_number`   | varchar(30)                           | YES      |           |                         |
| `garage_email`          | varchar(50)                           | YES      |           |                         |
| `owner_full_name`       | varchar(255)                          | YES      |           |                         |
| `owner_phone_number`    | varchar(255)                          | YES      |           |                         |
| `owner_email`           | varchar(255)                          | YES      |           |                         |
| `address`               | text                                  | YES      |           |                         |
| `latitude`              | decimal(10,8)                         | YES      |           |                         |
| `longitude`             | decimal(11,8)                         | YES      |           |                         |
| `skill`                 | text                                  | YES      |           |                         |
| `vehicle_specialization`| text                                  | YES      |           |                         |
| `business_license_url`  | text                                  | YES      |           | URL to uploaded document|
| `verification_status`   | enum(`pending`,`approved`,`rejected`) | NO       | `pending` |                         |
| `created_at`            | timestamp                             | NO       | now()     |                         |
| `updated_at`            | timestamp                             | NO       | now()     |                         |

**Indexes:** `user_id`, `verification_status`, `(latitude, longitude)`.

---

### `garage_operating_hours`

Weekly schedule for a garage (one row per day).

| Column        | Type      | Nullable | Default | Notes                                    |
|---------------|-----------|----------|---------|------------------------------------------|
| `id`          | uuid      | NO       |         | PK                                       |
| `garage_id`   | uuid      | NO       |         | FK → `garage_profiles.id` CASCADE        |
| `day_of_week` | smallint  | NO       |         | 1 = Monday … 7 = Sunday (CHECK enforced) |
| `is_open`     | boolean   | NO       | `true`  |                                          |
| `open_time`   | time      | YES      |         |                                          |
| `close_time`  | time      | YES      |         |                                          |
| `created_at`  | timestamp | NO       | now()   |                                          |
| `updated_at`  | timestamp | NO       | now()   |                                          |

**Constraints:** UNIQUE `(garage_id, day_of_week)` · CHECK `day_of_week BETWEEN 1 AND 7`.  
**Indexes:** `garage_id`.

---

## Enums summary

| Enum name            | Values                                      | Used in                  |
|----------------------|---------------------------------------------|--------------------------|
| `UserRole`           | `user`, `admin`, `mechanic`, `garage`        | `users.role`             |
| `UserStatus`         | `active`, `pending`, `suspended`            | `users.user_status`      |
| `LoginType`          | `telegram`, `facebook`, `phone`, `email`    | `users.login_type`       |
| `AuthProvider`       | `telegram`, `facebook`, `phone`             | `auth_identities.provider` |
| `UserGender`         | `male`, `female`, `other`                   | `user_profiles.gender`   |
| `DeviceStatus`       | `active`, `revoked`                         | `devices.status`         |
| `Channel`            | `otp_telegram`, `otp_sms`                   | `verify_otp.channel`     |
| `TokenStatus`        | `success`, `unauth`                         | `verify_token.status`    |
| `VerificationStatus` | `pending`, `approved`, `rejected`           | `mechanic_profiles`, `garage_profiles` |
| `FuelType` (inline)  | `petrol`, `diesel`, `hybrid`, `electric`    | `vehicles.fuel_type`     |
