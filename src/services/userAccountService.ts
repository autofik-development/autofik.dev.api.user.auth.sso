import { AppDataSource, getMinioClient } from '../config';
import { invalidateVehicles } from './vehicleCache';
import { DeletedUser, User, UserProfile, VerifyToken } from '../entities';
import { AuthError, AuthentikServiceUtiles, ErrorCodeUtiles, formatLocalTimestamp } from '../utils';

export const MAX_DELETE_REASON_LENGTH = 500;

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MIN_AGE_MINUTES = 30 * 24 * 60;

// 30 days. ACCOUNT_DELETE_MIN_AGE_MINUTES can only shorten it, for testing; a
// blank or unusable value keeps the default.
function minAccountAgeMinutes(): number {
  const raw = process.env.ACCOUNT_DELETE_MIN_AGE_MINUTES?.trim();
  const minutes = raw ? Number(raw) : DEFAULT_MIN_AGE_MINUTES;
  const usable = minutes >= 0 && minutes < DEFAULT_MIN_AGE_MINUTES;
  return usable ? minutes : DEFAULT_MIN_AGE_MINUTES;
}

function deletionTiming(createdAt: Date) {
  const minutes = minAccountAgeMinutes();
  const canDeleteAt = new Date(createdAt.getTime() + minutes * 60 * 1000);
  return { minutes, canDeleteAt };
}

export class UserAccountService {
  private authentikService = new AuthentikServiceUtiles();

  getAccountAge(user: User) {
    const { createdAt } = user;
    const { canDeleteAt } = deletionTiming(createdAt);
    const now = Date.now();
    const ageMs = Math.max(0, now - createdAt.getTime());
    const remainingMs = Math.max(0, canDeleteAt.getTime() - now);

    // Round the wait up so zero means deletion is already allowed.
    return {
      accountAgeDays: Math.floor(ageMs / DAY_MS),
      remainingDay: Math.ceil(remainingMs / DAY_MS),
      createAt: formatLocalTimestamp(createdAt),
      canDeleteAt: formatLocalTimestamp(canDeleteAt),
    };
  }

  // Permanently removes the user from this app, keeping only a DeletedUser row
  // with the reason they gave.
  async deleteAccount(user: User, reason: string): Promise<void> {
    this.assertOldEnough(user);

    const sessions = await AppDataSource.transaction(async (manager) => {
      // Read before the delete below cascades these rows away.
      const profile = await manager.findOne(UserProfile, { where: { userId: user.id } });
      const owned = await manager.find(VerifyToken, { where: { userId: user.id } });

      // Cascades to every user-owned table. Nothing deleted means a parallel
      // request got here first; failing keeps this one from recording twice.
      const { affected } = await manager.delete(User, { id: user.id });
      if (!affected) {
        const { code, statusCode, message } = ErrorCodeUtiles.USER_NOT_FOUND;
        throw new AuthError(code, statusCode, message);
      }

      await manager.insert(DeletedUser, {
        userUuid: user.id,
        userId: user.userId,
        phoneNumber: user.phoneNumber,
        username: profile?.username,
        reason,
        accountCreatedAt: user.createdAt,
      });
      return owned;
    });

    // Clean up only after the transaction commits.
    await invalidateVehicles(user.id);
    await this.removeAuthentikAccess(user, sessions);
    await this.deleteImages(user.id);
    console.log(`[UserAccountService.deleteAccount] userId=${user.id} deleted`);
  }

  private assertOldEnough(user: User): void {
    const { minutes, canDeleteAt } = deletionTiming(user.createdAt);
    if (canDeleteAt.getTime() <= Date.now()) return;
    // A shortened test value is shown in minutes, so the message stays true.
    const minAge = minutes === DEFAULT_MIN_AGE_MINUTES ? `30 days` : `${minutes} minutes`;
    throw new AuthError(
      'ACCOUNT_TOO_NEW',
      403,
      `Your account must be at least ${minAge} old to delete it. You can delete it after ${formatLocalTimestamp(canDeleteAt)}.`,
    );
  }

  // The Authentik user itself is kept, because the mechanic app signs in with
  // the same one. Only what this app created is removed — so endSession is
  // never given the username, which would end every app's sessions.
  // Best-effort: the account is already gone and its sessions no longer work
  // here, whatever Authentik answers.
  private async removeAuthentikAccess(user: User, sessions: VerifyToken[]): Promise<void> {
    try {
      await Promise.all(
        sessions.map((session) =>
          this.authentikService.endSession({
            refreshToken: session.refreshToken ?? undefined,
            sessionUuid: session.authentikSessionUuid ?? undefined,
          }),
        ),
      );
      if (user.authentikUserId) {
        await this.authentikService.purgeAppOauthTokens(user.authentikUserId);
      }
    } catch (err) {
      console.error(
        `[UserAccountService.deleteAccount] userId=${user.id} failed to remove Authentik access:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  // Best-effort: a storage failure only leaves files to clean up by hand.
  private async deleteImages(userId: string): Promise<void> {
    try {
      await getMinioClient().deleteUserImages(userId);
    } catch (err) {
      console.error(
        `[UserAccountService.deleteAccount] userId=${userId} failed to delete images:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
