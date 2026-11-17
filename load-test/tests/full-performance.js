// User performance test. This is the main entry point — pick a profile and go:
//
//   k6 run -e PROFILE=smoke  load-test/tests/full-performance.js   # sanity check first
//   k6 run -e PROFILE=load   load-test/tests/full-performance.js   # expected steady traffic
//   k6 run -e PROFILE=stress load-test/tests/full-performance.js   # find the breaking point
//   k6 run -e PROFILE=spike  load-test/tests/full-performance.js   # sudden burst + recovery
//   k6 run -e PROFILE=soak   load-test/tests/full-performance.js   # long steady hold
//
// See load-test/README.md for prerequisites (TELEGRAM_GATEWAY_TEST=true,
// reachable Authentik/Postgres/Redis/S3) and how the account pool works.
import { sleep } from 'k6';
import { resolveProfile } from '../config/profiles.js';
import { userAuthJourney, provisionAccount as provisionUser } from '../flows/userFlow.js';
import { poolPhone } from '../lib/identity.js';

const profile = resolveProfile();
const POOL_SIZE = Number(__ENV.POOL_SIZE || 20);
const THINK_TIME = Number(__ENV.THINK_TIME || 1);

export const options = {
  scenarios: {
    user_journey: { ...profile.executor, exec: 'runUserJourney' },
  },
  thresholds: profile.thresholds,
};

export function setup() {
  const userPhones = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    userPhones.push(provisionUser(poolPhone(i, '9')));
  }
  return { userPhones };
}

export function runUserJourney(data) {
  const phone = data.userPhones[Math.floor(Math.random() * data.userPhones.length)];
  userAuthJourney(phone);
  sleep(THINK_TIME);
}

