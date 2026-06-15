import { Vehicle } from '../entities/userVehicle';
import { VehicleRepository } from '../repositories/vehicleRepository';
import { AuthError, AuthErrors } from '../utils/errors';

const VALID_FUEL_TYPES = ['petrol', 'diesel', 'hybrid', 'electric'] as const;
type FuelType = (typeof VALID_FUEL_TYPES)[number];

export type VehicleInput = {
  carBrand?: string;
  carModel?: string;
  carModelYear?: string;
  fuelType?: FuelType;
};

export class VehicleService {
  private repo: VehicleRepository;

  constructor() {
    this.repo = new VehicleRepository();
  }

  async listVehicles(userId: string): Promise<Vehicle[]> {
    return await this.repo.findByUserId(userId);
  }

  async getVehicle(vehicleId: string, userId: string): Promise<Vehicle> {
    const vehicle = await this.repo.findById(vehicleId);
    if (!vehicle) {
      throw new AuthError(
        AuthErrors.VEHICLE_NOT_FOUND.code,
        AuthErrors.VEHICLE_NOT_FOUND.statusCode,
        AuthErrors.VEHICLE_NOT_FOUND.message,
      );
    }
    if (vehicle.userId !== userId) {
      throw new AuthError(
        AuthErrors.VEHICLE_FORBIDDEN.code,
        AuthErrors.VEHICLE_FORBIDDEN.statusCode,
        AuthErrors.VEHICLE_FORBIDDEN.message,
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
