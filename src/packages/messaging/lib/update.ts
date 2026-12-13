import { z } from "zod";

// Only the fields the assistant reads. Unknown fields are ignored, so new Bot
// API versions don't break parsing.
const updateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      message_id: z.number().int(),
      from: z.object({ id: z.number().int() }).optional(),
      chat: z.object({ id: z.number().int(), type: z.string() }),
      text: z.string().optional(),
    })
    .optional(),
});

export type IncomingMessage = {
  updateId: number;
  fromId: number;
  chatId: number;
  chatType: string;
  text: string | null;
};

export type ParsedUpdate =
  | { kind: "message"; message: IncomingMessage }
  | { kind: "ignored"; updateId: number | null };

export function parseUpdate(body: unknown): ParsedUpdate {
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return { kind: "ignored", updateId: null };
  const { update_id, message } = parsed.data;
  if (!message?.from) return { kind: "ignored", updateId: update_id };
  return {
    kind: "message",
    message: {
      updateId: update_id,
      fromId: message.from.id,
      chatId: message.chat.id,
      chatType: message.chat.type,
      text: message.text ?? null,
    },
  };
}
