import type { ChannelAdapter } from "./types";

// Mock. Succeeds unless the address contains "bounce".
export const email: ChannelAdapter = {
  async send({ key, to }) {
    if (to.includes("bounce")) return { ok: false, permanent: true, error: "bounced" };
    return { ok: true, providerId: `mock-email:${key}` };
  },
};
