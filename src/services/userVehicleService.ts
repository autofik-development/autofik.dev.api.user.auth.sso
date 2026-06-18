import { Vehicle } from '../entities';
import { UserVehicleRepository } from '../repositories';
import { AuthError, ErrorServiceUtiles } from '../utils';

const VALID_FUEL_TYPES = ['petrol', 'diesel', 'hybrid', 'electric'] as const;
type FuelType = (typeof VALID_FUEL_TYPES)[number];

export type VehicleInput = {
  carBrand?: string;
  carModel?: string;
  carModelYear?: string;
  fuelType?: FuelType;
};

export class UserVehicleService {
  private repo: UserVehicleRepository;

  constructor() {
    this.repo = new UserVehicleRepository();
  }

  async listVehicles(userId: string): Promise<Vehicle[]> {
    return await this.repo.findByUserId(userId);
  }

  async getVehicle(vehicleId: string, userId: string): Promise<Vehicle> {
    const vehicle = await this.repo.findById(vehicleId);
    if (!vehicle) {
      throw new AuthError(
        ErrorServiceUtiles.VEHICLE_NOT_FOUND.code,
        ErrorServiceUtiles.VEHICLE_NOT_FOUND.statusCode,
        ErrorServiceUtiles.VEHICLE_NOT_FOUND.message,
      );
    }
    if (vehicle.userId !== userId) {
      throw new AuthError(
        ErrorServiceUtiles.VEHICLE_FORBIDDEN.code,
        ErrorServiceUtiles.VEHICLE_FORBIDDEN.statusCode,
        ErrorServiceUtiles.VEHICLE_FORBIDDEN.message,
      );
    }
    return vehicle;
  }

  async createVehicle(userId: string, data: VehicleInput): Promise<Vehicle> {
    return await this.repo.create({ userId, ...data });
  }

  async updateVehicle(
    vehicleId: string,
    userId: string,
    data: Partial<VehicleInput>,
  ): Promise<Vehicle> {
    await this.getVehicle(vehicleId, userId);
    await this.repo.update(vehicleId, data);
    return (await this.repo.findById(vehicleId)) as Vehicle;
  }

  async deleteVehicle(vehicleId: string, userId: string): Promise<void> {
    await this.getVehicle(vehicleId, userId);
    await this.repo.delete(vehicleId);
  }
}
