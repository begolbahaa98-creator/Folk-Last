import { createApp } from '../server.ts';

/**
 * Vercel serverless entry point.
 *
 * Every `/api/*` request is rewritten to this function (see vercel.json) and
 * handled by the same Express app that `server.ts` runs locally / on Node hosts.
 * `server.ts` only calls `listen()` when it is the process entrypoint, so
 * importing it here does not start a second HTTP server.
 */
const app = createApp();

export default app;
