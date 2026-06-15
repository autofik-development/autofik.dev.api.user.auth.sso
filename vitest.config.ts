import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    env: {
      JWT_SECRET: 'test-jwt-secret',
      ACCESS_TOKEN_EXP: '15m',
      REFRESH_TOKEN_EXP: '7d',
      TELEGRAM_GATEWAY_TOKEN: 'test-gateway-token',
      TELEGRAM_GATEWAY_TTL: '300',
    },
  },
});
