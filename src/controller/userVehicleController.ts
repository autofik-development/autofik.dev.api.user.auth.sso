import { Request, Response } from 'express';
import { FuelType } from '../enum';
import { UserVehicleService, UserService } from '../services';
import { AuthError, ErrorCodeUtiles, SessionServiceUtiles } from '../utils';

export class UserVehicleController {
  private vehicleService = new UserVehicleService();
  private userService = new UserService();
  private sessionService = new SessionServiceUtiles();

  constructor() {
    this.listVehicles = this.listVehicles.bind(this);
    this.getVehicle = this.getVehicle.bind(this);
    this.createVehicle = this.createVehicle.bind(this);
    this.updateVehicle = this.updateVehicle.bind(this);
    this.deleteVehicle = this.deleteVehicle.bind(this);
  }

  private handleError(res: Response, err: unknown) {
    if (err instanceof AuthError) {
      return res.status(err.statusCode).json({ status: false, error: err.message, code: err.code });
    }
    console.error(err);
    return res
      .status(500)
      .json({ status: false, error: err instanceof Error ? err.message : 'Internal server error' });
  }

  private parseFuelType(value: unknown): FuelType | undefined {
    if (typeof value === 'string' && Object.values(FuelType).includes(value as FuelType)) {
      return value as FuelType;
    }
    return undefined;
  }

  async listVehicles(req: Request, res: Response) {
    try {
      const auth = req.auth;
      if (!auth) return res.status(401).json({ status: 'failure', error: ErrorCodeUtiles.INVALID_TOKEN.message });
      const vehicles = await this.vehicleService.listVehicles(auth.sub);
      return res.json({ vehicles });
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async getVehicle(req: Request, res: Response) {
    try {
      const auth = req.auth;
      if (!auth) return res.status(401).json({ status: 'failure', error: ErrorCodeUtiles.INVALID_TOKEN.message });
      const vehicle = await this.vehicleService.getVehicle(String(req.params.id), auth.sub);
      return res.json({ vehicle });
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async createVehicle(req: Request, res: Response) {
    try {
      const auth = req.auth;
      if (!auth) return res.status(401).json({ status: 'failure', error: ErrorCodeUtiles.INVALID_TOKEN.message });
      const { carBrand, carModel, carModelYear, fuelType } = req.body || {};
      const vehicle = await this.vehicleService.createVehicle(auth.sub, {
        carBrand: carBrand ? String(carBrand) : undefined,
        carModel: carModel ? String(carModel) : undefined,
        carModelYear: carModelYear ? String(carModelYear) : undefined,
        fuelType: this.parseFuelType(fuelType),
      });

      const isNowVerified = await this.userService.ensureVerificationRecord(auth.sub);
      if (isNowVerified) {
        await this.sessionService.updateProfileVerify(auth.sessionId, true);
      } else {
        await this.sessionService.updateProfileVerify(auth.sessionId, false);
      }

      return res.status(201).json({ vehicle });
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async updateVehicle(req: Request, res: Response) {
    try {
      const auth = req.auth;
      if (!auth) return res.status(401).json({ status: 'failure', error: ErrorCodeUtiles.INVALID_TOKEN.message });
      const { carBrand, carModel, carModelYear, fuelType } = req.body || {};
      const vehicle = await this.vehicleService.updateVehicle(String(req.params.id), auth.sub, {
        carBrand: carBrand ? String(carBrand) : undefined,
        carModel: carModel ? String(carModel) : undefined,
        carModelYear: carModelYear ? String(carModelYear) : undefined,
        fuelType: this.parseFuelType(fuelType),
      });
      return res.json({ vehicle });
    } catch (err) {
      return this.handleError(res, err);
    }
  }

  async deleteVehicle(req: Request, res: Response) {
    try {
      const auth = req.auth;
      if (!auth) return res.status(401).json({ status: 'failure', error: ErrorCodeUtiles.INVALID_TOKEN.message });
      await this.vehicleService.deleteVehicle(String(req.params.id), auth.sub);
      return res.json({ status: 'success' });
    } catch (err) {
      return this.handleError(res, err);
    }
  }
}
