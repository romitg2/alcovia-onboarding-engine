import { beforeEach, expect, test } from "vitest";
import { now } from "@/server/clock";
import { db } from "@/server/db";
import { seed } from "@/server/seed";
import { resetDb, setNow } from "./helpers";

beforeEach(resetDb);

test("seed run twice leaves one settings row and no duplicate rows", async () => {
  await seed(db);
  await seed(db);
  expect(await db.settings.count()).toBe(1);
  expect(await db.cro.count()).toBe(2);
  expect(await db.questionTree.count()).toBe(1);
  const keys = (await db.template.findMany()).map((t) => t.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).toContain("PARENT_FORM_LINK");
});

test("now() equals real time plus the offset", async () => {
  const before = Date.now();
  const real = await now();
  expect(real.getTime()).toBeGreaterThanOrEqual(before);
  expect(real.getTime()).toBeLessThan(before + 2000);

  const threeHours = 3 * 60 * 60 * 1000;
  await db.settings.update({ where: { id: 1 }, data: { clockOffsetMs: BigInt(threeHours) } });
  const shifted = await now();
  expect(shifted.getTime() - Date.now()).toBeGreaterThan(threeHours - 2000);
  expect(shifted.getTime() - Date.now()).toBeLessThanOrEqual(threeHours);
});

test("setNow puts the app clock on an exact moment", async () => {
  const target = new Date("2026-12-15T12:30:00Z");
  await setNow(target);
  const diff = (await now()).getTime() - target.getTime();
  expect(diff).toBeGreaterThanOrEqual(0);
  expect(diff).toBeLessThan(2000);
});
