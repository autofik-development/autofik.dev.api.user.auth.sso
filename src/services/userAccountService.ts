import { AppDataSource, getMinioClient } from '../config';
import { DeletedUser, User, UserProfile, VerifyToken } from '../entities';
import {
  AuthError,
  AuthentikServiceUtiles,
  ErrorCodeUtiles,
  formatLocalTimestamp,
} from '../utils';

export const MIN_ACCOUNT_AGE_DAYS = 30;
export const MAX_DELETE_REASON_LENGTH = 500;

const MIN_ACCOUNT_AGE_MS = MIN_ACCOUNT_AGE_DAYS * 24 * 60 * 60 * 1000;

export class UserAccountService {
  private authentikService = new AuthentikServiceUtiles();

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

    // Both after the commit: neither can be rolled back, and neither should
    // happen for an account that is still there.
    await this.removeAuthentikAccess(user, sessions);
    await this.deleteImages(user.id);
    console.log(`[UserAccountService.deleteAccount] userId=${user.id} deleted`);
  }

  private assertOldEnough(user: User): void {
    const canDeleteAt = new Date(user.createdAt.getTime() + MIN_ACCOUNT_AGE_MS);
    if (canDeleteAt.getTime() <= Date.now()) return;
    throw new AuthError(
      'ACCOUNT_TOO_NEW',
      403,
      `Your account must be at least ${MIN_ACCOUNT_AGE_DAYS} days old to delete it. You can delete it after ${formatLocalTimestamp(canDeleteAt)}.`,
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
