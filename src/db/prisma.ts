import { PrismaClient } from "@prisma/client";

// Global singleton prevents multiple PrismaClient instances during Next.js
// hot reloads in development.
declare global {
  // eslint-disable-next-line no-var
  var _prisma: PrismaClient | undefined;
}

export const db: PrismaClient =
  globalThis._prisma ?? (globalThis._prisma = new PrismaClient());
