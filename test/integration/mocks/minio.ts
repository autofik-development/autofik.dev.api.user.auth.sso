import { vi } from 'vitest';

// Object storage is a third-party network boundary; there is no MinIO
// container. Only the calls account deletion makes are provided.
export const minioMocks = {
  deleteUserImages: vi.fn(async () => undefined),
};
