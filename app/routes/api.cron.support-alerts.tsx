import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { isCronAuthorized, unauthorizedCronResponse } from "../utils/cron-auth.server";
import { sendSupportPush } from "../utils/support-push.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (!isCronAuthorized(request)) return unauthorizedCronResponse();
  const cutoff = new Date(Date.now() - 15 * 60_000);
  const candidates = await prisma.chatConversation.findMany({
    where: { status: { in: ["WAITING_FOR_AGENT", "ACTIVE_HUMAN_SUPPORT"] },
      expiresAt: { gt: new Date() }, lastCustomerMessageAt: { lte: cutoff },
      AND: [
        { OR: [{ lastAgentMessageAt: null }, { lastAgentMessageAt: { lt: prisma.chatConversation.fields.lastCustomerMessageAt } }] },
        { OR: [{ lastUnansweredAlertAt: null }, { lastUnansweredAlertAt: { lt: prisma.chatConversation.fields.lastCustomerMessageAt } }] },
      ] },
    orderBy: { lastCustomerMessageAt: "asc" }, take: 500,
    select: { id: true, lastCustomerMessageAt: true, lastAgentMessageAt: true, lastUnansweredAlertAt: true },
  });
  let sent = 0;
  for (const item of candidates) {
    const customerAt = item.lastCustomerMessageAt;
    if (!customerAt || (item.lastAgentMessageAt && item.lastAgentMessageAt >= customerAt) ||
      (item.lastUnansweredAlertAt && item.lastUnansweredAlertAt >= customerAt)) continue;
    const claimedAt = new Date();
    const claim = await prisma.chatConversation.updateMany({
      where: { id: item.id, status: { in: ["WAITING_FOR_AGENT", "ACTIVE_HUMAN_SUPPORT"] },
        lastCustomerMessageAt: customerAt, lastAgentMessageAt: item.lastAgentMessageAt,
        lastUnansweredAlertAt: item.lastUnansweredAlertAt },
      data: { lastUnansweredAlertAt: claimedAt },
    });
    if (!claim.count) continue;
    let delivered = false;
    try { delivered = await sendSupportPush({ kind: "unanswered", conversationId: item.id }); }
    catch { console.error("[support-alerts] Notification failed."); }
    if (delivered) sent++;
    else await prisma.chatConversation.updateMany({
      where: { id: item.id, lastUnansweredAlertAt: claimedAt },
      data: { lastUnansweredAlertAt: item.lastUnansweredAlertAt },
    });
  }
  return Response.json({ sent }, { headers: { "Cache-Control": "no-store" } });
};
