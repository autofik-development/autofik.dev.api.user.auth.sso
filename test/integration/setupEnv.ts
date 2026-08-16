import path from 'path';
import dotenv from 'dotenv';

// Runs before each integration test file is imported. `override: true` makes
// sure these values win even though src/config/*.ts each call the bare
// `dotenv.config()` (which loads the repo-root .env) at import time — dotenv
// never overwrites a variable that's already set, so as long as this file
// runs first, the real .env's dev/prod credentials are never touched.
dotenv.config({ path: path.resolve(__dirname, '../.env.integration'), override: true });
