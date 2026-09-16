import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  mockFindByAuthentikSub: vi.fn(),
  mockFindByPhone: vi.fn(),
  mockCreateWithPhone: vi.fn(),
  mockSetAuthentikSub: vi.fn(),
  mockUpdateServiceCode: vi.fn(),
  mockCreateOrUpdate: vi.fn(),
}));

vi.mock('../../src/services/userService', () => ({
  UserService: class {
    findByAuthentikSub = hoisted.mockFindByAuthentikSub;
    findByPhone = hoisted.mockFindByPhone;
    createWithPhone = hoisted.mockCreateWithPhone;
    setAuthentikSub = hoisted.mockSetAuthentikSub;
    updateServiceCode = hoisted.mockUpdateServiceCode;
  },
}));

vi.mock('../../src/repositories', () => ({
  UserAuthRepository: class {
    createOrUpdate = hoisted.mockCreateOrUpdate;
  },
}));

import { UserIdentityService } from '../../src/services/userIdentityService';
import { AuthError } from '../../src/utils/errorsUtiles';
import { UserStatus } from '../../src/enum';

const ACTIVE = { id: 'user-1', userStatus: UserStatus.ACTIVE };

/** What a verified Authentik access token looks like by the time it gets here. */
const CLAIMS = { sub: 'ak-sub-1', preferred_username: '15551234567', scope: 'openid' };

describe('UserIdentityService.resolveFromAccessToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.mockFindByAuthentikSub.mockResolvedValue(null);
    hoisted.mockFindByPhone.mockResolvedValue(null);
  });

  it('resolves an account already keyed on the token subject', async () => {
    hoisted.mockFindByAuthentikSub.mockResolvedValue({ ...ACTIVE, authentikSub: 'ak-sub-1' });

    const result = await new UserIdentityService().resolveFromAccessToken(CLAIMS);

    expect(result).toMatchObject({ created: false });
    expect(result.user.id).toBe('user-1');
    // Matching on `sub` alone — the phone is not consulted.
    expect(hoisted.mockFindByPhone).not.toHaveBeenCalled();
    expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
  });

  it('adopts an account that predates sub capture and stamps it', async () => {
    hoisted.mockFindByPhone.mockResolvedValue({ ...ACTIVE });

    const result = await new UserIdentityService().resolveFromAccessToken(CLAIMS);

    expect(hoisted.mockFindByPhone).toHaveBeenCalledWith('+15551234567');
    expect(hoisted.mockSetAuthentikSub).toHaveBeenCalledWith('user-1', 'ak-sub-1');
    expect(result.created).toBe(false);
    expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
  });

  it('provisions a local user the API has never seen', async () => {
    hoisted.mockCreateWithPhone.mockResolvedValue({
      id: 'user-new',
      userStatus: UserStatus.PENDING,
    });

    const result = await new UserIdentityService().resolveFromAccessToken(CLAIMS);

    expect(hoisted.mockCreateWithPhone).toHaveBeenCalledWith('+15551234567', 'phone');
    expect(hoisted.mockSetAuthentikSub).toHaveBeenCalledWith('user-new', 'ak-sub-1');
    expect(hoisted.mockCreateOrUpdate).toHaveBeenCalledWith('phone', '+15551234567', {
      userId: 'user-new',
    });
    expect(result).toMatchObject({ created: true });
  });

  it('records the calling service when one is given', async () => {
    hoisted.mockFindByAuthentikSub.mockResolvedValue({ ...ACTIVE });

    await new UserIdentityService().resolveFromAccessToken(CLAIMS, {
      serviceCode: 'customer-app',
    });

    expect(hoisted.mockUpdateServiceCode).toHaveBeenCalledWith('user-1', 'customer-app');
  });

  it('rejects a token with no subject', async () => {
    await expect(
      new UserIdentityService().resolveFromAccessToken({ preferred_username: '15551234567' }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejects an unknown subject whose token names no usable phone', async () => {
    // Nothing to match on and nothing to provision from.
    await expect(
      new UserIdentityService().resolveFromAccessToken({ sub: 'ak-sub-1' }),
    ).rejects.toBeInstanceOf(AuthError);
    expect(hoisted.mockCreateWithPhone).not.toHaveBeenCalled();
  });

  it('ignores a preferred_username that is not a phone number', async () => {
    await expect(
      new UserIdentityService().resolveFromAccessToken({
        sub: 'ak-sub-1',
        preferred_username: 'akadmin',
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(hoisted.mockFindByPhone).not.toHaveBeenCalled();
  });

  it('answers 403, not 401, for a suspended account', async () => {
    hoisted.mockFindByAuthentikSub.mockResolvedValue({
      id: 'user-1',
      userStatus: UserStatus.SUSPENDED,
    });

    await expect(new UserIdentityService().resolveFromAccessToken(CLAIMS)).rejects.toMatchObject({
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
    });
  });
});
