import type { ChannelAdapter } from "./types";

// Mock. A number ending in 1111 works here, which is what makes the fallback visible.
export const sms: ChannelAdapter = {
  async send({ key, to }) {
    if (to.endsWith("0000")) return { ok: false, permanent: true, error: "invalid number" };
    return { ok: true, providerId: `mock-sms:${key}` };
  },
};
