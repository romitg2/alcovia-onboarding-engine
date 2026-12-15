import "../src/server/env";
import { db } from "../src/server/db";
import { seed } from "../src/server/seed";

seed(db)
  .then(() => console.log("Seeded."))
  .finally(() => db.$disconnect());
