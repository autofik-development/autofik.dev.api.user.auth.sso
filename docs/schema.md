# Garage Fix — Auth & User Schema

> Senior's design, kept intact. Notes only describe how each field is *used* with the authentik flow — no columns changed, renamed, or removed.

**Source of truth:** authentik owns identity / role / `is_active` / `profile_verified`, which drive the JWT claims microservices read. The tables below are the auth service's own ledger + mirrors. Live OTP codes live in **Redis**, not in any table here.

**Rule:** microservices authorize off the authentik **JWT claim**, never off these tables.

---

## Enum types

| Type | Values |
|------|--------|
| `user_role` | user · garage · mechanic · admin |
| `user_status_type` | pending · active · suspended |
| `login_channel` | telegram · mail · phone |
| `identity_provider` | telegram · facebook · phone |
| `gender_type` | male · female · other |
| `fuel_type` | petrol · diesel · hybrid · electric |
| `device_status` | active · revoked |
| `otp_channel` | otp_telegram · otp_sms |
| `verify_status` | success · unauth |

---

## 1. users

Mirror of the authentik user. `role` and `user_status` are write-through mirrors — update them whenever the authentik value changes.

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | Internal user ID (PK) |
| authentik_user_id | VARCHAR(255) | — | Link to authentik (authoritative identity), unique |
| role | `user_role` | `user` | Mirror of authentik group |
| phone_number | VARCHAR(20) | — | Phone number, unique |
| login_type | `login_channel` | `telegram` | Preferred / last login channel |
| referral_code | VARCHAR(20) | NULL | e.g. `USC-1AA-0001`, unique |
| user_status | `user_status_type` | `pending` | Mirror of `is_active` + `profile_verified` |
| last_login | TIMESTAMPTZ | NULL | Last login time |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## 2. auth_identities

Linked provider identities (social / future). Telegram via Gateway is phone-only, so `provider_user_id` stays NULL for it.

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | — | FK → users |
| provider | `identity_provider` | NOT NULL | telegram / facebook / phone |
| provider_user_id | VARCHAR(255) | NULL | Provider account ID (NULL for Telegram Gateway) |
| provider_username | VARCHAR(255) | NULL | Social username |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## 3. user_profiles

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | — | FK → users |
| username | VARCHAR(100) | NULL | Public username |
| profile_image | TEXT | NULL | Profile image URL |
| gender | `gender_type` | NULL | male / female / other |
| dob | DATE | NULL | Date of birth |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## 4. vehicles

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | — | FK → users |
| car_brand | TEXT | NULL | Brand of car the user drives |
| car_model | TEXT | NULL | Model of car |
| car_model_year | TEXT | NULL | Year of car model |
| fuel_type | `fuel_type` | NULL | petrol / diesel / hybrid / electric |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## 5. devices

One row per client device; keys the per-device app-password token in authentik (`tg-<authentik_pk>-<client_device_id>`).

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | — | FK → users |
| client_device_id | VARCHAR(255) | — | Client-generated device ID |
| user_agent | TEXT | NULL | Device user agent |
| last_ip | INET | NULL | Last seen IP |
| status | `device_status` | `active` | active / revoked |
| last_seen | TIMESTAMPTZ | NULL | Last seen time |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## 6. verify_otp

**Flow:** live OTP code is in Redis. Populate `user_id` *after* the user is created (on register the user doesn't exist when the code is sent). `otp_token` is an internal 30-min onboarding handle — the token the **client** holds is authentik's provisional JWT.

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | NULL | FK → users (set post-creation) |
| channel | `otp_channel` | NOT NULL | otp_telegram / otp_sms |
| verified | BOOLEAN | `false` | Provider verified |
| otp_token | VARCHAR(255) | NULL | Generated after `verified = true` (internal handle) |
| otp_token_exp | TIMESTAMPTZ | NULL | 30 min — profile-setup window |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## 7. verify_profile

**Flow:** keep as a record of profile verification. The authoritative gate is the authentik attribute / JWT claim — do not authorize off this table.

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | — | FK → users |
| user_profile_id | UUID | — | FK → user_profiles |
| verified | BOOLEAN | `false` | Provider verified |
| created_at | TIMESTAMPTZ | `now()` | Created date |

---

## 8. verify_token

Per-device auth-state record + re-mint credential.

**Flow:** `refresh_token` holds the authentik **app-password token id** (`tg-<authentik_pk>-<client_device_id>`). `client_credentials` issues no OAuth refresh token, so this column stores the credential used to re-mint instead. Progression: `otp_verify=true` (provisional, 30 min) → `profile_verify=true` (full). The 7-day window is enforced as `created_at + interval '7 days'` (or add an explicit `expires_at` later).

| Column | Type | Default | Description |
|--------|------|---------|-------------|
| id | UUID | `gen_random_uuid()` | PK |
| user_id | UUID | — | FK → users |
| device_id | UUID | — | FK → devices |
| otp_verify | BOOLEAN | `false` | OTP passed |
| profile_verify | BOOLEAN | `false` | Profile completed (your profile gate) |
| status | `verify_status` | `unauth` | success / unauth |
| refresh_token | VARCHAR(255) | NULL | = authentik app-password token id (not an OAuth refresh token) |
| created_at | TIMESTAMPTZ | `now()` | Created date |
| updated_at | TIMESTAMPTZ | `now()` | Updated date |

---

## Relationships

```mermaid
erDiagram
    users ||--o{ auth_identities : "linked providers"
    users ||--o{ user_profiles : "profile"
    users ||--o{ vehicles : "owns"
    users ||--o{ devices : "registers"
    users ||--o{ verify_otp : "otp attempts"
    users ||--o{ verify_profile : "profile checks"
    users ||--o{ verify_token : "auth-state per device"
    user_profiles ||--o{ verify_profile : "verified"
    devices ||--o{ verify_token : "binds"
```
