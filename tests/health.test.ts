import { expect, test } from "vitest";
import { publicCaller } from "./helpers";

test("health procedure answers", async () => {
  expect(await publicCaller().health()).toEqual({ ok: true });
});
