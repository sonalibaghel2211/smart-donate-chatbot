export interface ChatMessageCursor {
  id: string;
  createdAt: Date;
}

const ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function encodeChatMessageCursor(message: ChatMessageCursor) {
  return `${message.createdAt.toISOString()}|${message.id}`;
}

export function decodeChatMessageCursor(value: string | null) {
  if (!value) return { ok: true as const, cursor: null };
  const separator = value.indexOf("|");
  if (separator < 0) return { ok: false as const };

  const createdAtValue = value.slice(0, separator);
  const id = value.slice(separator + 1);
  const createdAt = new Date(createdAtValue);
  if (!ID_PATTERN.test(id) || !Number.isFinite(createdAt.getTime())) {
    return { ok: false as const };
  }
  return { ok: true as const, cursor: { id, createdAt } };
}

export function chatMessageBeforeWhere(cursor: ChatMessageCursor | null) {
  if (!cursor) return {};
  return {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  };
}
