import { randomUUID } from "node:crypto";
import db from "../db.server";
import { unauthenticated } from "../shopify.server";

export async function enqueueBackgroundJob({
    shop,
    type,
    payloadKey,
    payloadJson,
}: {
    shop: string;
    type: string;
    payloadKey: string;
    payloadJson: string;
}): Promise<{ id: string } | null> {
    const existing = await db.backgroundJob.findUnique({
        where: { shop_type_payloadKey: { shop, type, payloadKey } },
        select: { id: true, status: true },
    });

    if (!existing) {
        try {
            const created = await db.backgroundJob.create({
                data: {
                    type,
                    payloadKey,
                    payload: payloadJson,
                    shop,
                },
                select: { id: true },
            });
            return created;
        } catch (createErr: any) {
            if (createErr?.code === "P2002") {
                await db.backgroundJob.updateMany({
                    where: { shop, type, payloadKey, status: "failed" },
                    data: {
                        status: "pending",
                        nextRunAt: new Date(),
                        attempts: 0,
                        lastError: null,
                        leaseOwner: null,
                        payload: payloadJson,
                    },
                });
                return db.backgroundJob.findUnique({
                    where: { shop_type_payloadKey: { shop, type, payloadKey } },
                    select: { id: true },
                });
            }
            throw createErr;
        }
    }

    if (existing.status === "failed") {
        await db.backgroundJob.updateMany({
            where: { id: existing.id, status: "failed" },
            data: {
                status: "pending",
                nextRunAt: new Date(),
                attempts: 0,
                lastError: null,
                leaseOwner: null,
                payload: payloadJson,
            },
        });
    }

    return { id: existing.id };
}

export async function drainBackgroundJobs({
    type,
    maxJobs = 20,
    targetJobId,
    cleanupCompletedDays = 30,
    handler,
}: {
    type: string;
    maxJobs?: number;
    targetJobId?: string;
    cleanupCompletedDays?: number;
    handler: (ctx: { shop: string; admin: any; payload: any; jobId: string; workerId: string }) => Promise<void>;
}): Promise<{ completed: number; failed: string[]; staleFailed: number; cleaned: number }> {
    const now = new Date();
    let cleaned = 0;
    let staleFailed = 0;

    if (!targetJobId) {
        const cleanupResult = await db.backgroundJob.deleteMany({
            where: {
                type,
                status: "completed",
                updatedAt: { lt: new Date(now.getTime() - cleanupCompletedDays * 24 * 60 * 60 * 1000) },
            },
        });
        cleaned = cleanupResult.count;

        const staleResult = await db.backgroundJob.updateMany({
            where: {
                type,
                status: "processing",
                nextRunAt: { lte: now },
                attempts: { gte: 5 },
            },
            data: {
                status: "failed",
                lastError: "lease expired after max attempts",
                leaseOwner: null,
            },
        });
        staleFailed = staleResult.count;

        // L-6: Purge stale WebhookProcessingLock rows older than 24 hours.
        await db.webhookProcessingLock.deleteMany({
            where: {
                createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
            },
        }).catch(() => {});
    }

    const candidates = await db.backgroundJob.findMany({
        where: {
            ...(targetJobId ? { id: targetJobId } : {}),
            type,
            OR: [
                { status: { in: ["pending", "retrying"] } },
                { status: "processing", nextRunAt: { lte: now } },
            ],
            nextRunAt: { lte: now },
            attempts: { lt: 5 },
        },
        orderBy: { createdAt: "asc" },
        take: maxJobs,
    });

    let completed = 0;
    const failed: string[] = [];

    for (const candidate of candidates) {
        const leaseUntil = new Date(Date.now() + 10 * 60_000);
        const workerId = randomUUID();
        const leaseClaimTime = new Date();
        const claimed = await db.backgroundJob.updateMany({
            where: {
                id: candidate.id,
                type,
                status: candidate.status === "processing" ? "processing" : { in: ["pending", "retrying"] },
                nextRunAt: { lte: leaseClaimTime },
            },
            data: {
                status: "processing",
                nextRunAt: leaseUntil,
                attempts: { increment: 1 },
                leaseOwner: workerId,
                lastError: null,
            },
        });
        if (claimed.count !== 1) continue;

        const job = await db.backgroundJob.findUnique({ where: { id: candidate.id } });
        if (!job) continue;

        try {
            const { admin } = await unauthenticated.admin(job.shop);
            if (!admin) {
                throw new Error(`Shopify admin context unavailable for shop ${job.shop}`);
            }
            await handler({
                shop: job.shop,
                admin,
                payload: JSON.parse(job.payload),
                jobId: job.id,
                workerId,
            });
            const completion = await db.backgroundJob.updateMany({
                where: { id: job.id, status: "processing", leaseOwner: workerId },
                data: { status: "completed", lastError: null, leaseOwner: null },
            });
            if (completion.count === 1) completed++;
        } catch (error) {
            const message = error instanceof Error ? error.message.slice(0, 4000) : String(error);
            failed.push(job.id);
            await db.backgroundJob.updateMany({
                where: { id: job.id, leaseOwner: workerId, status: "processing" },
                data: {
                    status: job.attempts >= 5 ? "failed" : "retrying",
                    nextRunAt: new Date(Date.now() + Math.pow(2, job.attempts) * 60_000),
                    lastError: message,
                    leaseOwner: null,
                },
            });
        }
    }

    return { completed, failed, staleFailed, cleaned };
}
