import { AppDataSource } from '../config';
import { VerifyProfile } from '../entities';
import { Repository } from 'typeorm';

export class UserProfileVerificationService {
  private repo: Repository<VerifyProfile>;

  constructor() {
    this.repo = AppDataSource.getRepository(VerifyProfile);
  }

  async createIfEligible(userId: string, userProfileId: string): Promise<VerifyProfile | null> {
    const existing = await this.repo.findOne({ where: { userId } });
    if (existing) return existing;

    const record = this.repo.create({ userId, userProfileId, verified: true });
    return await this.repo.save(record);
  }

  async checkVerified(userId: string): Promise<boolean> {
    const existing = await this.repo.findOne({ where: { userId } });
    return Boolean(existing && existing.verified);
  }
}
