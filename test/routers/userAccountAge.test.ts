import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDataSource } from '../../src/config';
import { VerifyToken } from '../../src/entities';
import userRouter from '../../src/routers/user';

const app = express();
app.use('/api/user', userRouter);

const path = '/api/user/account/age';
const sessionId = '11111111-1111-4111-8111-111111111111';
const getAge = () => request(app).get(path).set('Authorization', `Bearer ${sessionId}`);

describe('GET /api/user/account/age', () => {
  beforeEach(() => {
    vi.stubEnv('ACCOUNT_DELETE_MIN_AGE_MINUTES', undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-31T19:59:59.999Z'));

    // Only the session lookup is mocked. The request runs through the real auth guard.
    const session = {
      id: sessionId,
      user: { id: 'user-1', createdAt: new Date('2026-01-01T20:00:00Z') },
    } as VerifyToken;
    vi.spyOn(AppDataSource.getRepository(VerifyToken), 'find').mockResolvedValue([session]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('returns UTC+7 timestamps and one day left just before the cutoff', async () => {
    const res = await getAge().expect(200);
    expect(res.body).toEqual({
      status: 'success',
      message: 'Account age retrieved successfully',
      code: 'ACCOUNT_AGE_SUCCESS',
      state: 'user_account_age',
      data: {
        accountAgeDays: 29,
        remainingDay: 1,
        createAt: '2026-01-02 03:00:00',
        canDeleteAt: '2026-02-01 03:00:00',
      },
    });
  });

  it('returns zero days left at the exact deletion time', async () => {
    vi.setSystemTime(new Date('2026-01-31T20:00:00Z'));
    const res = await getAge().expect(200);
    expect(res.body.data).toMatchObject({ accountAgeDays: 30, remainingDay: 0 });
  });

  it('rejects a missing bearer token without exposing account data', async () => {
    const res = await request(app).get(path).expect(401);
    expect(res.body.code).toBe('INVALID_TOKEN');
    expect(res.body).not.toHaveProperty('data');
  });
});
