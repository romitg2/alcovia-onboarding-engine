import { publicProcedure, router } from "../trpc";
import { adminRouter } from "./admin";
import { parentFormRouter } from "./parentForm";
import { studentAppRouter } from "./studentApp";

export const appRouter = router({
  health: publicProcedure.query(() => ({ ok: true })),
  admin: adminRouter,
  parentForm: parentFormRouter,
  studentApp: studentAppRouter,
});

export type AppRouter = typeof appRouter;
