import { Repository } from 'typeorm';
import { AppDataSource, getMinioClient } from '../config';
import { Mechanic, MechanicKyc } from '../entities';
import { KycStatus } from '../enum';
import { AuthError, ErrorCodeUtiles } from '../utils';

export class MechanicVerifyDocumentService {
  private kycRepository: Repository<MechanicKyc>;

  constructor() {
    this.kycRepository = AppDataSource.getRepository(MechanicKyc);
  }

  async findById(id: string): Promise<Mechanic | null> {
    return await AppDataSource.getRepository(Mechanic).findOne({
      where: { id },
      relations: { kyc: true },
    });
  }

  async getKyc(mechanicId: string): Promise<MechanicKyc | null> {
    return await this.kycRepository.findOne({ where: { mechanicId } });
  }

  private async deleteExistingPath(
    mechanicId: string,
    existingPath: string | undefined | null,
    folder: string,
  ): Promise<void> {
    if (!existingPath) return;
    const minioClient = getMinioClient();
    const parsed = minioClient.parseObjectKey(existingPath);
    if (parsed) {
      try {
        await minioClient.deleteKycDocument(parsed.key);
      } catch {
        console.error(
          `[MechanicVerifyDocumentService] Failed to delete old ${folder} for mechanic ${mechanicId}:`,
          parsed.key,
        );
      }
    }
  }

  async updateVerifyDocument(
    mechanicId: string,
    type: 'selfie' | 'work-video' | 'national-id',
    filePath: string,
  ): Promise<MechanicKyc> {
    const existing = await this.kycRepository.findOne({ where: { mechanicId } });

    if (existing) {
      if (type === 'selfie') {
        await this.deleteExistingPath(mechanicId, existing.selfiePath, type);
        existing.selfiePath = filePath;
      } else if (type === 'work-video') {
        await this.deleteExistingPath(mechanicId, existing.workVideoPath, type);
        existing.workVideoPath = filePath;
      } else {
        await this.deleteExistingPath(mechanicId, existing.nationalIdPath, type);
        existing.nationalIdPath = filePath;
      }
      return await this.kycRepository.save(existing);
    }

    const created = this.kycRepository.create({ mechanicId });
    if (type === 'selfie') {
      created.selfiePath = filePath;
    } else if (type === 'work-video') {
      created.workVideoPath = filePath;
    } else {
      created.nationalIdPath = filePath;
    }
    return await this.kycRepository.save(created);
  }

  // Sets the KYC review status directly from the caller's value (e.g.
  // 'approved'/'rejected' from an upstream admin gateway) — this endpoint has
  // no app-level auth, so it must only ever be reachable from a trusted
  // internal caller, never exposed publicly.
  async updateKycStatus(mechanicId: string, status: KycStatus): Promise<MechanicKyc> {
    const existing = await this.kycRepository.findOne({ where: { mechanicId } });

    if (!existing) {
      throw new AuthError(
        ErrorCodeUtiles.KYC_NOT_FOUND.code,
        ErrorCodeUtiles.KYC_NOT_FOUND.statusCode,
        ErrorCodeUtiles.KYC_NOT_FOUND.message,
      );
    }

    existing.status = status;
    return await this.kycRepository.save(existing);
  }

  async uploadDocument(
    mechanicId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
    folder: string,
  ): Promise<string> {
    const minioClient = getMinioClient();
    const uploadResult = await minioClient.uploadKycDocument(
      mechanicId,
      fileBuffer,
      contentType,
      originalName,
      folder,
    );
    return uploadResult.url;
  }
}
