import { expect, test } from "vitest";
import { appRouter } from "@/server/routers";

test("health procedure answers", async () => {
  const caller = appRouter.createCaller({});
  expect(await caller.health()).toEqual({ ok: true });
});
