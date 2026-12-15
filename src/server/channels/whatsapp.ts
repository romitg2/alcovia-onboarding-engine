import type { ChannelAdapter } from "./types";

// Mock. Succeeds unless the number ends in a magic value.
export const whatsapp: ChannelAdapter = {
  async send({ key, to }) {
    if (to.endsWith("0000")) return { ok: false, permanent: true, error: "invalid number" };
    if (to.endsWith("1111")) return { ok: false, error: "WhatsApp provider timeout" };
    return { ok: true, providerId: `mock-wa:${key}` };
  },
};
