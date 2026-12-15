import { PrismaClient, type Prisma } from "@prisma/client";

// One client per process. The global keeps `next dev` hot reloads from opening new pools.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

// Either the client itself or the client inside a $transaction callback.
export type Db = Prisma.TransactionClient;
