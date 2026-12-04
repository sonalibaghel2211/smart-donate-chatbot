export interface ParsedGeminiChatResponse<ActionKey extends string> {
  answer: string;
  handoff: boolean;
  actionKey: ActionKey | null;
}

export const CHATBOT_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
] as const;

function isTransientGeminiRequestError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

export async function requestGeminiWithFallback(
  primaryModel: string,
  request: (model: string) => Promise<Response>,
): Promise<{ response: Response; model: string; fallbackUsed: boolean }> {
  const models = [
    primaryModel,
    ...CHATBOT_FALLBACK_MODELS.filter((model) => model !== primaryModel),
  ];

  const requestModel = async (
    index: number,
  ): Promise<{ response: Response; model: string; fallbackUsed: boolean }> => {
    const model = models[index];
    try {
      const response = await request(model);
      if (response.status !== 503 || index === models.length - 1) {
        return { response, model, fallbackUsed: index > 0 };
      }
    } catch (error) {
      if (!isTransientGeminiRequestError(error) || index === models.length - 1) {
        throw error;
      }
    }

    return requestModel(index + 1);
  };

  return requestModel(0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseGeminiChatResponse<ActionKey extends string>(
  payload: unknown,
  isActionKey: (value: string) => value is ActionKey,
): ParsedGeminiChatResponse<ActionKey> | null {
  if (!isRecord(payload) || !Array.isArray(payload.candidates)) return null;

  const candidate = payload.candidates[0];
  if (!isRecord(candidate) || !isRecord(candidate.content)) return null;
  const parts = candidate.content.parts;
  if (!Array.isArray(parts)) return null;

  let responseText: string | undefined;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (
      isRecord(part) &&
      typeof part.text === "string" &&
      part.thought !== true
    ) {
      responseText = part.text;
      break;
    }
  }
  if (!responseText) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    return null;
  }

  if (
    !isRecord(parsed) ||
    typeof parsed.answer !== "string" ||
    !parsed.answer.trim() ||
    typeof parsed.handoff !== "boolean"
  ) {
    return null;
  }

  return {
    answer: parsed.answer,
    handoff: parsed.handoff,
    actionKey:
      typeof parsed.openPage === "string" && isActionKey(parsed.openPage)
        ? parsed.openPage
        : null,
  };
}
