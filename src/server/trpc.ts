import { initTRPC, TRPCError } from "@trpc/server";
import { isAdminRequest } from "./auth";

export type Context = {
  isAdmin: boolean;
  resHeaders: Headers; // lets the login procedure set the cookie
};

export function createContext(req: Request, resHeaders: Headers): Context {
  return { isAdmin: isAdminRequest(req), resHeaders };
}

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;

// Every admin procedure except login goes through this.
export const adminProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.isAdmin) throw new TRPCError({ code: "UNAUTHORIZED", message: "Admin login required" });
  return next();
});
