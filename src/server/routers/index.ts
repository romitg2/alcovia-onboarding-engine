import { publicProcedure, router } from "../trpc";
import { adminRouter } from "./admin";

export const appRouter = router({
  health: publicProcedure.query(() => ({ ok: true })),
  admin: adminRouter,
});

export type AppRouter = typeof appRouter;
