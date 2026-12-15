import type { Channel } from "@prisma/client";
import { email } from "./email";
import { sms } from "./sms";
import type { ChannelAdapter } from "./types";
import { whatsapp } from "./whatsapp";

export const adapters: Record<Channel, ChannelAdapter> = {
  WHATSAPP: whatsapp,
  SMS: sms,
  EMAIL: email,
};
