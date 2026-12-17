export interface ParsedGroqChatResponse<ActionKey extends string> {
  answer: string;
  handoff: boolean;
  actionKey: ActionKey | null;
  /** The article the AI says covers the question. Check it before use. */
  helpTopic: string | null;
}

export const GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b";
export const GROQ_CHAT_COMPLETIONS_URL =
  "https://api.groq.com/openai/v1/chat/completions";

export interface AiProvider {
  url: string;
  model: string;
  headers: Record<string, string>;
  /** Request fields only this provider accepts. */
  options: Record<string, unknown>;
}

/**
 * CHATBOT_AI_PROVIDER chooses who answers questions the help library can't:
 * "groq" (default), "ollama" for a model on your own machine, or "off".
 * Returns null when no AI is available, and the closest topics are offered.
 */
export function getAiProvider(
  env: Record<string, string | undefined> = process.env,
): AiProvider | null {
  const provider = env.CHATBOT_AI_PROVIDER?.trim().toLowerCase() || "groq";
  if (provider === "ollama") {
    const baseUrl = env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434";
    return {
      url: `${baseUrl.replace(/\/$/, "")}/v1/chat/completions`,
      model: env.OLLAMA_MODEL?.trim() || "qwen2.5:7b-instruct",
      headers: {},
      options: { temperature: 0 },
    };
  }
  const apiKey = env.GROQ_API_KEY?.trim();
  if (provider !== "groq" || !apiKey) return null;
  return {
    url: GROQ_CHAT_COMPLETIONS_URL,
    model: env.GROQ_MODEL?.trim() || GROQ_DEFAULT_MODEL,
    headers: { Authorization: `Bearer ${apiKey}` },
    options: { reasoning_effort: "low" },
  };
}

function isTransientGroqRequestError(error: unknown) {
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

export async function requestGroqWithRetry(
  model: string,
  request: (model: string) => Promise<Response>,
  cancellationSignal?: AbortSignal,
): Promise<{ response: Response; model: string; retried: boolean }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await request(model);
      if (response.status !== 503 || attempt === 1) {
        return { response, model, retried: attempt > 0 };
      }
    } catch (error) {
      if (
        !isTransientGroqRequestError(error) ||
        attempt === 1 ||
        cancellationSignal?.aborted
      ) {
        throw error;
      }
    }
  }

  throw new Error("Groq request ended without a response.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseGroqChatResponse<ActionKey extends string>(
  payload: unknown,
  isActionKey: (value: string) => value is ActionKey,
): ParsedGroqChatResponse<ActionKey> | null {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) return null;

  const choice = payload.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) return null;
  const responseText = choice.message.content;
  if (typeof responseText !== "string" || !responseText.trim()) return null;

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
    typeof parsed.handoff !== "boolean" ||
    typeof parsed.openPage !== "string"
  ) {
    return null;
  }

  if (parsed.openPage !== "none" && !isActionKey(parsed.openPage)) return null;

  return {
    answer: parsed.answer,
    handoff: parsed.handoff,
    actionKey:
      parsed.openPage !== "none" && isActionKey(parsed.openPage)
        ? parsed.openPage
        : null,
    helpTopic:
      typeof parsed.helpTopic === "string" && parsed.helpTopic !== "none"
        ? parsed.helpTopic
        : null,
  };
}
