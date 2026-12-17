import { Vehicle } from '../entities';
import { UserVehicleRepository } from '../repositories';
import { AuthError, ErrorCodeUtiles } from '../utils';
import { getMinioClient } from '../config';
import { invalidateVehicles, withVehicleCache } from './vehicleCache';

export type VehicleInput = {
  carBrand?: string;
  carModel?: string;
  carModelYear?: string;
  fuelType?: string;
  licensePlate?: string;
  image?: string;
  isActive?: boolean;
};

export class UserVehicleService {
  private repo: UserVehicleRepository;

  constructor() {
    this.repo = new UserVehicleRepository();
  }

  async listVehicles(userId: string, options?: { fresh?: boolean }): Promise<Vehicle[]> {
    const load = () => this.repo.findByUserId(userId);
    return options?.fresh ? load() : withVehicleCache(userId, undefined, load);
  }

  async getVehicle(vehicleId: string, userId: string): Promise<Vehicle> {
    return withVehicleCache(userId, vehicleId, () => this.loadOwnedVehicle(vehicleId, userId));
  }

  // Authorize mutations against the current database row, even when a GET is cached.
  private async loadOwnedVehicle(vehicleId: string, userId: string): Promise<Vehicle> {
    const vehicle = await this.repo.findById(vehicleId);
    if (!vehicle) {
      throw new AuthError(
        ErrorCodeUtiles.VEHICLE_NOT_FOUND.code,
        ErrorCodeUtiles.VEHICLE_NOT_FOUND.statusCode,
        ErrorCodeUtiles.VEHICLE_NOT_FOUND.message,
      );
    }
    if (vehicle.userId !== userId) {
      throw new AuthError(
        ErrorCodeUtiles.VEHICLE_FORBIDDEN.code,
        ErrorCodeUtiles.VEHICLE_FORBIDDEN.statusCode,
        ErrorCodeUtiles.VEHICLE_FORBIDDEN.message,
      );
    }
    return vehicle;
  }

  async createVehicle(userId: string, data: VehicleInput): Promise<Vehicle> {
    const vehicle = await this.repo.create({ userId, ...data });
    await invalidateVehicles(userId);
    return vehicle;
  }

  async updateVehicle(
    vehicleId: string,
    userId: string,
    data: Partial<VehicleInput>,
  ): Promise<Vehicle> {
    await this.loadOwnedVehicle(vehicleId, userId);
    await this.repo.update(vehicleId, data);
    await invalidateVehicles(userId);
    return this.loadOwnedVehicle(vehicleId, userId);
  }

  async deleteVehicle(vehicleId: string, userId: string): Promise<void> {
    await this.loadOwnedVehicle(vehicleId, userId);
    await this.repo.delete(vehicleId);
    await invalidateVehicles(userId);
  }

  // Used on create — there's no existing vehicle row/image to clean up yet.
  async uploadNewVehicleImage(
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<string> {
    const minioClient = getMinioClient();
    const uploadResult = await minioClient.uploadVehicleImage(
      userId,
      fileBuffer,
      contentType,
      originalName,
    );
    return uploadResult.url;
  }

  // Used on update — verifies ownership and deletes the previous image (if any)
  // before uploading the replacement.
  async replaceVehicleImage(
    vehicleId: string,
    userId: string,
    fileBuffer: Buffer,
    contentType: string,
    originalName: string,
  ): Promise<string> {
    const existing = await this.loadOwnedVehicle(vehicleId, userId);
    const minioClient = getMinioClient();

    if (existing.image) {
      const parsed = minioClient.parseObjectKey(existing.image);
      if (parsed) {
        try {
          await minioClient.deleteVehicleImage(parsed.key);
        } catch {
          console.error(
            `[UserVehicleService] Failed to delete old vehicle image for vehicle ${vehicleId}:`,
            parsed.key,
          );
        }
      }
    }

    return await this.uploadNewVehicleImage(userId, fileBuffer, contentType, originalName);
  }
}
