import { tick } from "@/server/engine/tick";

// Same tick() the worker runs. For a cron on hosts that cannot run a long-lived process.
export async function POST() {
  return Response.json(await tick());
}
