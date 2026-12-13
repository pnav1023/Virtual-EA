import type { TokenCipher } from "../../encryption/index.js";
import type { TelegramClient } from "../../messaging/index.js";
import type { Db } from "../../store/index.js";

/** The OAuth client registered in Google Cloud. */
export type GoogleApp = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type GoogleTokenSet = {
  accessToken: string;
  /** Google sends one on consent; a refresh usually doesn't, and the old one stays valid. */
  refreshToken: string | null;
  expiresInSeconds: number;
  scope: string;
};

/** One event on the managed calendar. Its text is only the label and instructions. */
export type CalendarEvent = {
  summary: string;
  description: string | null;
  start: Date;
  end: Date;
  timeZone: string;
};

/** Google refused the code, the refresh token or the access token. */
export class GoogleAuthError extends Error {}

/** The managed calendar no longer exists, e.g. he deleted it. */
export class CalendarNotFoundError extends Error {}

/** Anything else: an outage, a rate limit, a timeout. Worth retrying. */
export class CalendarApiError extends Error {
  constructor(
    readonly status: number | null,
    message: string
  ) {
    super(message);
  }
}

/** The Google surface the assistant uses. The real adapter calls Google; tests use `fake.ts`. */
export interface GoogleCalendarClient {
  /** The consent page for this app, carrying `state` back to the callback. */
  authorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<GoogleTokenSet>;
  refresh(refreshToken: string): Promise<GoogleTokenSet>;
  /** Creates a secondary calendar owned by this app and returns its id. */
  createCalendar(
    accessToken: string,
    calendar: { summary: string; description: string; timeZone: string }
  ): Promise<string>;
  /** Creates the event with this id, or replaces it (restoring it if deleted). */
  putEvent(
    accessToken: string,
    calendarId: string,
    eventId: string,
    event: CalendarEvent
  ): Promise<void>;
  /** Deletes the event; an event that is already gone counts as deleted. */
  deleteEvent(
    accessToken: string,
    calendarId: string,
    eventId: string
  ): Promise<void>;
}

/** Calendar publishing is on only when Google and the encryption key are configured. */
export type CalendarSetup =
  | { ready: true; google: GoogleCalendarClient; cipher: TokenCipher }
  | { ready: false; missing: string[] };

/** What connecting and publishing need. */
export type CalendarDeps = {
  db: Db;
  google: GoogleCalendarClient;
  cipher: TokenCipher;
  telegram: TelegramClient;
  telegramUserId: number;
};
