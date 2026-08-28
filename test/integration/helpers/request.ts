import request from 'supertest';
import type { Express } from 'express';

// `/api/user`, `/api/mechanic` and `/webhook` all sit behind
// requireServiceCode (src/middleware/serviceCodeMiddleware.ts) — the gateway
// stamps every call with a `service-code` header. Integration tests call
// createApp() directly, bypassing the gateway, so this must match one of
// SERVICE_CODES from test/.env.integration.
export const TEST_SERVICE_CODE = 'integration-test-service';

export function req(app: Express) {
  return {
    get: (url: string) => request(app).get(url).set('service-code', TEST_SERVICE_CODE),
    post: (url: string) => request(app).post(url).set('service-code', TEST_SERVICE_CODE),
    put: (url: string) => request(app).put(url).set('service-code', TEST_SERVICE_CODE),
    patch: (url: string) => request(app).patch(url).set('service-code', TEST_SERVICE_CODE),
    delete: (url: string) => request(app).delete(url).set('service-code', TEST_SERVICE_CODE),
  };
}
