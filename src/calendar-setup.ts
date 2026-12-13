import type { GoogleSetup } from "./config.js";
import {
  createGoogleCalendarClient,
  type CalendarSetup,
} from "./packages/calendar/index.js";
import { createTokenCipher } from "./packages/encryption/index.js";

export function calendarSetup(google: GoogleSetup): CalendarSetup {
  if (!google.app) return { ready: false, missing: google.missing };
  return {
    ready: true,
    google: createGoogleCalendarClient(google.app),
    cipher: createTokenCipher(google.encryptionKey),
  };
}
