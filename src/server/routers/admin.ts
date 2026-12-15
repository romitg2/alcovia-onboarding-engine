import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ADMIN_COOKIE, safeEqual, sessionValue } from "../auth";
import { applyEvent } from "../engine/applyEvent";
import { tick } from "../engine/tick";
import { adminProcedure, publicProcedure, router } from "../trpc";

export const entryInput = z.object({
  studentName: z.string().trim().min(1),
  parentName: z.string().trim().min(1),
  parentPhone: z.string().trim().min(8),
  parentEmail: z.email(),
});

export const adminRouter = router({
  // The only admin procedure that works without the cookie.
  login: publicProcedure.input(z.object({ password: z.string() })).mutation(({ input, ctx }) => {
    if (!safeEqual(input.password, process.env.ADMIN_PASSWORD ?? "")) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Wrong password" });
    }
    ctx.resHeaders.append(
      "Set-Cookie",
      `${ADMIN_COOKIE}=${sessionValue()}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`,
    );
    return { ok: true };
  }),

  logout: publicProcedure.mutation(({ ctx }) => {
    ctx.resHeaders.append("Set-Cookie", `${ADMIN_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  }),

  me: publicProcedure.query(({ ctx }) => ({ isAdmin: ctx.isAdmin })),

  // Same event shape and code path as a payment. The form creates requestId once
  // when it opens, so a double click sends the same key twice and enters one student.
  grantTrial: adminProcedure
    .input(entryInput.extend({ requestId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const { requestId, ...payload } = input;
      const result = await applyEvent({
        type: "TRIAL_GRANTED",
        idempotencyKey: `trial:${requestId}`,
        payload,
      });
      await tick();
      return result;
    }),
});
