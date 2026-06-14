import { Request, Response } from 'express';
import { VehicleService } from '../../services/vehicleService';
import { AuthError, AuthErrors } from '../../utils/errors';

const VALID_FUEL_TYPES = ['petrol', 'diesel', 'hybrid', 'electric'] as const;

const vehicleService = new VehicleService();

function handleError(res: Response, err: unknown) {
  if (err instanceof AuthError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  console.error(err);
  return res
    .status(500)
    .json({ error: err instanceof Error ? err.message : 'Internal server error' });
}

export async function createVehicle(req: Request, res: Response) {
  try {
    const auth = req.auth;
    if (!auth) {
      return res
        .status(401)
        .json({ error: AuthErrors.INVALID_TOKEN.message, code: AuthErrors.INVALID_TOKEN.code });
    }

    const { carBrand, carModel, carModelYear, fuelType } = req.body || {};

    if (fuelType !== undefined && !VALID_FUEL_TYPES.includes(fuelType)) {
      return res.status(400).json({
        error: `fuelType must be one of: ${VALID_FUEL_TYPES.join(', ')}`,
      });
    }

    const vehicle = await vehicleService.createVehicle(auth.sub, {
      carBrand: carBrand ? String(carBrand) : undefined,
      carModel: carModel ? String(carModel) : undefined,
      carModelYear: carModelYear ? String(carModelYear) : undefined,
      fuelType: fuelType as (typeof VALID_FUEL_TYPES)[number] | undefined,
    });

    return res.status(201).json(vehicle);
  } catch (err) {
    return handleError(res, err);
  }
}

export async function listVehicles(req: Request, res: Response) {
  try {
    const auth = req.auth;
    if (!auth) {
      return res
        .status(401)
        .json({ error: AuthErrors.INVALID_TOKEN.message, code: AuthErrors.INVALID_TOKEN.code });
    }

    const vehicles = await vehicleService.listVehicles(auth.sub);
    return res.json(vehicles);
  } catch (err) {
    return handleError(res, err);
  }
}

export async function getVehicle(req: Request, res: Response) {
  try {
    const auth = req.auth;
    if (!auth) {
      return res
        .status(401)
        .json({ error: AuthErrors.INVALID_TOKEN.message, code: AuthErrors.INVALID_TOKEN.code });
    }

    const vehicle = await vehicleService.getVehicle(String(req.params.id), auth.sub);
    return res.json(vehicle);
  } catch (err) {
    return handleError(res, err);
  }
}

export async function updateVehicle(req: Request, res: Response) {
  try {
    const auth = req.auth;
    if (!auth) {
      return res
        .status(401)
        .json({ error: AuthErrors.INVALID_TOKEN.message, code: AuthErrors.INVALID_TOKEN.code });
    }

    const { carBrand, carModel, carModelYear, fuelType } = req.body || {};

    if (fuelType !== undefined && !VALID_FUEL_TYPES.includes(fuelType)) {
      return res.status(400).json({
        error: `fuelType must be one of: ${VALID_FUEL_TYPES.join(', ')}`,
      });
    }

    const updates: Record<string, string | undefined> = {};
    if (carBrand !== undefined) updates.carBrand = String(carBrand);
    if (carModel !== undefined) updates.carModel = String(carModel);
    if (carModelYear !== undefined) updates.carModelYear = String(carModelYear);
    if (fuelType !== undefined) updates.fuelType = String(fuelType);

    const vehicle = await vehicleService.updateVehicle(String(req.params.id), auth.sub, updates);
    return res.json(vehicle);
  } catch (err) {
    return handleError(res, err);
  }
}

export async function deleteVehicle(req: Request, res: Response) {
  try {
    const auth = req.auth;
    if (!auth) {
      return res
        .status(401)
        .json({ error: AuthErrors.INVALID_TOKEN.message, code: AuthErrors.INVALID_TOKEN.code });
    }

    await vehicleService.deleteVehicle(String(req.params.id), auth.sub);
    return res.status(204).send();
  } catch (err) {
    return handleError(res, err);
  }
}
