import { publicProcedure, router } from "../trpc";
import { adminRouter } from "./admin";
import { parentFormRouter } from "./parentForm";

export const appRouter = router({
  health: publicProcedure.query(() => ({ ok: true })),
  admin: adminRouter,
  parentForm: parentFormRouter,
});

export type AppRouter = typeof appRouter;
