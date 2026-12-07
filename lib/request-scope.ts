import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Marks a request as the mobile app's (set by withUser in lib/mobile/api.ts and by the picture
 * route). Only inside it does lib/session.ts accept the app's `Authorization: Bearer` token, so a
 * copied app token can't reach the website's other routes (backups, exports, payroll files), which
 * don't check the phone's signature.
 */
export const appRequest = new AsyncLocalStorage<true>();
