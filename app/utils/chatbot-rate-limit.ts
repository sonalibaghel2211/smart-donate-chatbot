export const CHATBOT_RATE_LIMIT_MAX = 20;
export const HUMAN_SUPPORT_RATE_LIMIT_MAX = 60;
export const CHATBOT_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
export const CHATBOT_RATE_LIMIT_CHANNEL = {
  AI: "AI",
  HUMAN_SUPPORT: "HUMAN_SUPPORT",
} as const;

export function getRateLimitRetryAfter(
  requestTimes: readonly Date[],
  now: Date,
  limit = CHATBOT_RATE_LIMIT_MAX,
): number | null {
  const nowMs = now.getTime();
  const cutoff = nowMs - CHATBOT_RATE_LIMIT_WINDOW_MS;
  const recentRequests = requestTimes
    .map((requestTime) => requestTime.getTime())
    .filter((requestTime) => requestTime > cutoff && requestTime <= nowMs)
    .sort((left, right) => left - right);

  if (recentRequests.length < limit) return null;

  return Math.max(
    1,
    Math.ceil(
      (recentRequests[0] + CHATBOT_RATE_LIMIT_WINDOW_MS - nowMs) / 1000,
    ),
  );
}
