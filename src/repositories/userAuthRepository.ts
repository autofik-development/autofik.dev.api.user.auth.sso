import { Repository } from 'typeorm';
import { AppDataSource } from '../database/config';
import { UserAuthProvider } from '../entities/userAuthProvider';

export class UserAuthRepository {
  private repo: Repository<UserAuthProvider>;

  constructor() {
    this.repo = AppDataSource.getRepository(UserAuthProvider);
  }

  async findByProvider(provider: string, providerUserId: string) {
    return await this.repo.findOne({
      where: { provider, providerUserId },
      relations: { user: true },
    });
  }

  async findByUserId(userId: string) {
    return await this.repo.find({ where: { userId } });
  }

  async create(mapping: Partial<UserAuthProvider>) {
    const entity = this.repo.create(mapping);
    return await this.repo.save(entity);
  }

  async createOrUpdate(provider: string, providerUserId: string, data: Partial<UserAuthProvider>) {
    const existing = await this.findByProvider(provider, providerUserId);
    if (existing) {
      await this.repo.update(existing.id, { ...data });
      return await this.findByProvider(provider, providerUserId);
    }

    return await this.create({ provider, providerUserId, ...data });
  }

  async linkToUser(provider: string, providerUserId: string, userId: string) {
    return await this.createOrUpdate(provider, providerUserId, { userId });
  }
}
