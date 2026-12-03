import { AppDataSource, getMinioClient } from '../config';
import { DeletedUser, User, UserProfile } from '../entities';
import {
  AuthError,
  AuthentikServiceUtiles,
  ErrorCodeUtiles,
  formatLocalTimestamp,
  suppressBackchannelLogout,
} from '../utils';

export const MIN_ACCOUNT_AGE_DAYS = 30;
export const MAX_DELETE_REASON_LENGTH = 500;

const MIN_ACCOUNT_AGE_MS = MIN_ACCOUNT_AGE_DAYS * 24 * 60 * 60 * 1000;

export class UserAccountService {
  private authentikService = new AuthentikServiceUtiles();

  // Permanently removes the user here and in Authentik, keeping only a
  // DeletedUser row with the reason they gave.
  async deleteAccount(user: User, reason: string): Promise<void> {
    this.assertOldEnough(user);

    // Removing the Authentik user ends its sessions, which makes Authentik
    // POST a back-channel logout at us while the rows below are still locked.
    await suppressBackchannelLogout(user.id);

    await AppDataSource.transaction(async (manager) => {
      // Read before the delete below cascades the profile away.
      const profile = await manager.findOne(UserProfile, { where: { userId: user.id } });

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

      // Deliberately last and inside the transaction: a database failure never
      // reaches Authentik, and an Authentik failure rolls the database back.
      await this.deleteIdentity(user);
    });

    // After the commit, because deleted files cannot be rolled back.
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

  private async deleteIdentity(user: User): Promise<void> {
    try {
      await this.authentikService.deleteUser(user.phoneNumber, user.authentikUserId);
    } catch (err) {
      console.error(
        `[UserAccountService.deleteAccount] userId=${user.id} authentik delete failed:`,
        err instanceof Error ? err.message : err,
      );
      throw new AuthError('AUTHENTIK_ERROR', 503, 'Failed to delete account in identity provider');
    }
  }

  // Best-effort: the account is already gone, so a storage failure only leaves
  // files to clean up by hand.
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
