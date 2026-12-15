export type SendInput = {
  key: string; // the message's dedupeKey. A real provider should treat it as an idempotency key.
  to: string;
  body: string;
};

export type SendResult = {
  ok: boolean;
  permanent?: boolean; // true = retrying cannot help (invalid number, bounced address)
  error?: string;
  providerId?: string;
};

// Going live means writing one of these per provider. The flow does not change.
export interface ChannelAdapter {
  send(input: SendInput): Promise<SendResult>;
}
