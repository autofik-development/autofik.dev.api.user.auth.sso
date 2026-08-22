import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const hoisted = vi.hoisted(() => ({
  mockUploadDocument: vi.fn(async (): Promise<string> => 'https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg'),
  mockUpdateVerifyDocument: vi.fn(async (): Promise<any> => ({ id: 'kyc-id', mechanicId: 'mechanic-123' })),
  mockEnsureVerificationRecord: vi.fn(async (): Promise<boolean> => true),
  mockUpdateProfileVerify: vi.fn(async (): Promise<void> => undefined),
}));

vi.mock('../../src/services/mechanicVerifyDocumentService', () => ({
  MechanicVerifyDocumentService: vi.fn().mockImplementation(function () {
    return {
      uploadDocument: hoisted.mockUploadDocument,
      updateVerifyDocument: hoisted.mockUpdateVerifyDocument,
    };
  }),
}));

vi.mock('../../src/services/mechanicProfileService', () => ({
  MechanicProfileService: vi.fn().mockImplementation(function () {
    return {
      ensureVerificationRecord: hoisted.mockEnsureVerificationRecord,
    };
  }),
}));

vi.mock('../../src/services/mechanicSessionService', () => ({
  MechanicSessionServiceUtiles: vi.fn().mockImplementation(function () {
    return {
      updateProfileVerify: hoisted.mockUpdateProfileVerify,
    };
  }),
}));

vi.mock('../../src/utils', () => ({
  AuthError: class AuthError extends Error {
    constructor(public code: string, public statusCode: number, message: string) {
      super(message);
    }
  },
  ApiResponse: {
    success: vi.fn((res: Response, data: unknown, _msg: string, code: string) =>
      res.status(200).json({ status: 'success', code, data }),
    ),
    failure: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'failure', message, code }),
    ),
    error: vi.fn((res: Response, message: string, code: string, status: number) =>
      res.status(status).json({ status: 'error', message, code }),
    ),
  },
}));

import { MechanicVerifyDocumentController } from '../../src/controller/mechanicVerifyDocumentController';

function makeRes() {
  const json = vi.fn();
  const end = vi.fn();
  const status = vi.fn(() => ({ json, end }));
  const set = vi.fn();
  return { res: { status, set } as unknown as Response, status, json, end, set };
}

function makeFile(originalname: string, mimetype: string, buffer: Buffer) {
  return {
    originalname,
    mimetype,
    buffer,
  } as Express.Multer.File;
}

describe('MechanicVerifyDocumentController.updateVerifyDocument', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 400 when no files are provided', async () => {
    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: undefined,
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockUploadDocument).not.toHaveBeenCalled();
  });

  it('returns 400 when files object is empty', async () => {
    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {},
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockUploadDocument).not.toHaveBeenCalled();
  });

  it('returns 400 when none of the provided fields are valid document types', async () => {
    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        'invalid-field': [makeFile('file.txt', 'text/plain', Buffer.from('test'))],
      },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(400);
    expect(hoisted.mockUploadDocument).not.toHaveBeenCalled();
  });

  it('uploads a single valid document and returns 200', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg');
    hoisted.mockUpdateVerifyDocument.mockResolvedValue({ id: 'kyc-1', mechanicId: 'mechanic-123' });

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockUploadDocument).toHaveBeenCalledWith(
      'mechanic-123',
      expect.any(Buffer),
      'image/jpeg',
      'selfie.jpg',
      'selfie',
    );
    expect(hoisted.mockUpdateVerifyDocument).toHaveBeenCalledWith('mechanic-123', 'selfie', expect.any(String));
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'success',
        code: 'VERIFY_DOCUMENT_UPDATE_SUCCESS',
        data: expect.arrayContaining([
          expect.objectContaining({ type: 'selfie', path: expect.any(String) }),
        ]),
      }),
    );
  });

  it('uploads multiple valid documents in one request and returns an array', async () => {
    hoisted.mockUploadDocument
      .mockResolvedValueOnce('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg')
      .mockResolvedValueOnce('https://s3.amazonaws.com/bucket/kyc/work-video/mechanic-123.mp4');

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
        'work-video': [makeFile('work.mp4', 'video/mp4', Buffer.from('video-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockUploadDocument).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ type: 'selfie' }),
          expect.objectContaining({ type: 'work-video' }),
        ]),
      }),
    );
  });

  it('skips a failed file upload but still returns the successful ones', async () => {
    hoisted.mockUploadDocument
      .mockResolvedValueOnce('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg')
      .mockRejectedValueOnce(new Error('upload failed'));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
        'work-video': [makeFile('work.mp4', 'video/mp4', Buffer.from('video-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockUploadDocument).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ type: 'selfie' }),
        ]),
      }),
    );
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('Upload failed for work-video'),
      expect.any(Error),
    );

    consoleSpy.mockRestore();
  });

  it('returns 500 when all uploads fail', async () => {
    hoisted.mockUploadDocument.mockRejectedValue(new Error('upload failed'));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(hoisted.mockEnsureVerificationRecord).not.toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it('calls ensureVerificationRecord and updateProfileVerify after successful uploads', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg');
    hoisted.mockUpdateVerifyDocument.mockResolvedValue({ id: 'kyc-1', mechanicId: 'mechanic-123' });

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockEnsureVerificationRecord).toHaveBeenCalledWith('mechanic-123');
    expect(hoisted.mockUpdateProfileVerify).toHaveBeenCalledWith('session-123', true);
  });

  it('handles national-id upload correctly', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/national-id/mechanic-123.jpg');

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        'national-id': [makeFile('id.jpg', 'image/png', Buffer.from('id-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockUploadDocument).toHaveBeenCalledWith(
      'mechanic-123',
      expect.any(Buffer),
      'image/png',
      'id.jpg',
      'national-id',
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ type: 'national-id' }),
        ]),
      }),
    );
  });

  it('skips a field whose file array is present but empty', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/work-video/mechanic-123.mp4');

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [],
        'work-video': [makeFile('work.mp4', 'video/mp4', Buffer.from('video-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockUploadDocument).toHaveBeenCalledTimes(1);
    expect(hoisted.mockUploadDocument).toHaveBeenCalledWith(
      'mechanic-123',
      expect.any(Buffer),
      'video/mp4',
      'work.mp4',
      'work-video',
    );
    expect(status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([expect.objectContaining({ type: 'work-video' })]),
      }),
    );
  });

  it('returns the AuthError response when ensureVerificationRecord throws an AuthError (outer catch)', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg');
    hoisted.mockUpdateVerifyDocument.mockResolvedValue({ id: 'kyc-1', mechanicId: 'mechanic-123' });

    const { AuthError } = await import('../../src/utils');
    hoisted.mockEnsureVerificationRecord.mockRejectedValueOnce(
      new AuthError('MECHANIC_NOT_FOUND', 404, 'Mechanic not found'),
    );

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failure',
        message: 'Mechanic not found',
        code: 'MECHANIC_NOT_FOUND',
      }),
    );
    expect(hoisted.mockUpdateProfileVerify).not.toHaveBeenCalled();
  });

  it('returns 500 and logs when ensureVerificationRecord throws a generic error (outer catch)', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg');
    hoisted.mockUpdateVerifyDocument.mockResolvedValue({ id: 'kyc-1', mechanicId: 'mechanic-123' });
    hoisted.mockEnsureVerificationRecord.mockRejectedValueOnce(new Error('db unavailable'));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'error', message: 'db unavailable', code: 'INTERNAL_SERVER_ERROR' }),
    );
    expect(consoleSpy).toHaveBeenCalledWith(expect.any(Error));

    consoleSpy.mockRestore();
  });

  it('returns 500 with a generic message when updateProfileVerify throws a non-Error value (outer catch)', async () => {
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/selfie/mechanic-123.jpg');
    hoisted.mockUpdateVerifyDocument.mockResolvedValue({ id: 'kyc-1', mechanicId: 'mechanic-123' });
    hoisted.mockEnsureVerificationRecord.mockResolvedValueOnce(true);
    hoisted.mockUpdateProfileVerify.mockRejectedValueOnce('boom');

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const controller = new MechanicVerifyDocumentController();
    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res, status, json } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'error', message: 'Internal server error', code: 'INTERNAL_SERVER_ERROR' }),
    );

    consoleSpy.mockRestore();
  });

  it('resolveDocumentType returns null for a type that is not one of the allowed literals', () => {
    // resolveDocumentType is private; it is only ever invoked internally with
    // literals drawn from the allowed-fields list, so this exercises its
    // fallback branch directly rather than via the public entry point.
    const controller = new MechanicVerifyDocumentController();
    const resolve = (controller as any).resolveDocumentType.bind(controller);

    expect(resolve('selfie')).toBe('selfie');
    expect(resolve('not-a-real-type')).toBeNull();
  });

  it('skips pushing an upload when resolveDocumentType yields no type for an allowed field', async () => {
    // Forces the `if (type)` false branch inside the allowed-fields loop,
    // which cannot occur through the public API since every field passed to
    // resolveDocumentType there is already one of the three valid literals.
    hoisted.mockUploadDocument.mockResolvedValue('https://s3.amazonaws.com/bucket/kyc/work-video/mechanic-123.mp4');

    const controller = new MechanicVerifyDocumentController();
    vi.spyOn(controller as any, 'resolveDocumentType').mockReturnValueOnce(null);

    const req = {
      auth: { sub: 'mechanic-123', sessionId: 'session-123' },
      files: {
        selfie: [makeFile('selfie.jpg', 'image/jpeg', Buffer.from('image-bytes'))],
      },
    } as unknown as Request;
    const { res, status } = makeRes();

    await controller.updateVerifyDocument(req, res);

    expect(hoisted.mockUploadDocument).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(400);
  });
});
