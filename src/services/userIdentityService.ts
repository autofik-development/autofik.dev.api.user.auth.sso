import { User } from '../entities';
import { AuthProvider, LoginType, UserStatus } from '../enum';
import { AuthError } from '../utils/errorsUtiles';
import { UserAuthRepository } from '../repositories';
import { UserService } from './userService';

const E164_PATTERN = /^\+[1-9]\d{6,14}$/;

export interface ResolvedIdentity {
  user: User;
  /** True when this request is what created the local row. */
  created: boolean;
}

/**
 * Turns a verified Authentik access token into the local user behind it.
 *
 * This is the whole of the resource-server model on our side: Authentik owns
 * authentication, so by the time a token reaches here the customer is already
 * proven — the only question left is which row in `users` they are. There is no
 * session to look up and nothing to hand over first, which is what makes
 * POST /api/user/auth/session unnecessary rather than merely optional.
 *
 * `sub` is the identity. It is stable for the life of the Authentik account
 * (the provider's sub_mode is hashed_user_id), unique, and — unlike the phone
 * number — cannot be reassigned to someone else, so it is what `users` is keyed
 * on. The phone is still read from `preferred_username`, but only to adopt
 * accounts that predate `sub` capture and to populate a new row.
 */
export class UserIdentityService {
  private userService: UserService;
  private authRepository: UserAuthRepository;

  constructor() {
    this.userService = new UserService();
    this.authRepository = new UserAuthRepository();
  }

  /**
   * The local user for `claims`, provisioned on first sight.
   *
   * Throws {@link AuthError} 401 when the token identifies nobody this API can
   * resolve or create, and 403 when it resolves to a suspended account — the
   * token is fine there, the account is not.
   */
  async resolveFromAccessToken(
    claims: Record<string, unknown>,
    opts?: { serviceCode?: string },
  ): Promise<ResolvedIdentity> {
    const sub = typeof claims.sub === 'string' ? claims.sub.trim() : '';
    if (!sub) {
      throw new AuthError('INVALID_TOKEN', 401, 'Access token carries no subject');
    }

    const phone = this.phoneFromClaims(claims);

    let user = await this.userService.findByAuthentikSub(sub);
    let created = false;

    // Accounts created before the token's `sub` was recorded — by the OTP
    // login, or by an earlier build — are matched on the phone once and
    // stamped with their `sub`, so this branch runs at most once per account.
    if (!user && phone) {
      user = await this.userService.findByPhone(phone);
      if (user) {
        await this.userService.setAuthentikSub(user.id, sub);
        user.authentikSub = sub;
      }
    }

    if (!user) {
      // Authentik authenticated someone this API has never seen. Refusing here
      // would strand a customer who signed up through the app's own Authentik
      // flow, so the local row is created on the spot — empty, pending, and
      // owning nothing until they complete onboarding.
      if (!phone) {
        throw new AuthError('INVALID_TOKEN', 401, 'Access token carries no usable phone number');
      }

      user = await this.userService.createWithPhone(phone, LoginType.PHONE);
      await this.userService.setAuthentikSub(user.id, sub);
      user.authentikSub = sub;
      await this.authRepository.createOrUpdate(AuthProvider.PHONE, phone, { userId: user.id });
      created = true;
    }

    if (user.userStatus === UserStatus.SUSPENDED) {
      throw new AuthError('ACCOUNT_SUSPENDED', 403, 'This account has been suspended');
    }

    if (opts?.serviceCode) {
      await this.userService.updateServiceCode(user.id, opts.serviceCode);
    }

    return { user, created };
  }

  /**
   * The E.164 phone the token names, or '' when it names none.
   *
   * Authentik stores the customer's phone as their `username`, and its
   * `preferred_username` claim carries it back without the leading `+`.
   */
  private phoneFromClaims(claims: Record<string, unknown>): string {
    const raw =
      typeof claims.preferred_username === 'string' ? claims.preferred_username.trim() : '';
    if (!raw) return '';

    const candidate = raw.startsWith('+') ? raw : `+${raw}`;
    return E164_PATTERN.test(candidate) ? candidate : '';
  }
}
