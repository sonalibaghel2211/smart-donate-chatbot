type Bucket = {
    count: number;
    resetAt: number;
};

const buckets = new Map<string, Bucket>();
let lastPruneAt = 0;

function getClientIp(request: Request): string {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
        const first = forwarded.split(",")[0]?.trim();
        if (first) return first;
    }
    return (
        request.headers.get("cf-connecting-ip")?.trim() ||
        request.headers.get("x-real-ip")?.trim() ||
        "unknown"
    );
}

/**
 * Simple in-memory fixed-window rate limiter keyed by scope + shop + client IP.
 */
export function checkProxyRateLimit(
    request: Request,
    shop: string,
    scope: string,
    limit: number,
    windowMs = 60_000,
): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    if (now - lastPruneAt > windowMs) {
        lastPruneAt = now;
        for (const [key, bucket] of buckets.entries()) {
            if (bucket.resetAt <= now) {
                buckets.delete(key);
            }
        }
    }

    const key = `${scope}:${shop}:${getClientIp(request)}`;
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return { allowed: true, retryAfterSec: 0 };
    }

    if (existing.count >= limit) {
        return {
            allowed: false,
            retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
        };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
}

export function storefrontCorsHeaders(request: Request, shop?: string): Record<string, string> {
    const origin = request.headers.get("origin");
    const allowedOrigin = shop ? `https://${shop}` : null;
    if (origin && allowedOrigin && origin === allowedOrigin) {
        return {
            "Access-Control-Allow-Origin": allowedOrigin,
            "Vary": "Origin",
        };
    }
    return {};
}
