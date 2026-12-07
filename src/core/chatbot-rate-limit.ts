export const CHATBOT_RATE_LIMIT_MAX = 20;
export const CHATBOT_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export function getRateLimitRetryAfter(
  requestTimes: readonly Date[],
  now: Date,
): number | null {
  const nowMs = now.getTime();
  const cutoff = nowMs - CHATBOT_RATE_LIMIT_WINDOW_MS;
  const recentRequests = requestTimes
    .map((requestTime) => requestTime.getTime())
    .filter((requestTime) => requestTime > cutoff && requestTime <= nowMs)
    .sort((left, right) => left - right);

  if (recentRequests.length < CHATBOT_RATE_LIMIT_MAX) return null;

  return Math.max(
    1,
    Math.ceil(
      (recentRequests[0] + CHATBOT_RATE_LIMIT_WINDOW_MS - nowMs) / 1000,
    ),
  );
}
