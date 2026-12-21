import type { Prisma } from "@prisma/client";

const publicAgent = { id: true, name: true, email: true } as const;

/**
 * Finds or creates the agent for a verified sign-in. The approved email is the
 * identity: one person can use Google one day and a password the next, and the
 * provider gives each method a different subject.
 */
export async function saveSupportAgent(
  tx: Prisma.TransactionClient,
  { oidcSubject, email, name }: { oidcSubject: string; email: string; name: string },
) {
  const existing = await tx.supportAgent.findUnique({ where: { email }, select: { id: true } });
  if (!existing) {
    return tx.supportAgent.upsert({
      where: { oidcSubject }, create: { oidcSubject, email, name }, update: { email, name }, select: publicAgent,
    });
  }
  const owner = await tx.supportAgent.findUnique({ where: { oidcSubject }, select: { id: true } });
  return tx.supportAgent.update({
    where: { id: existing.id },
    // Another agent row can still hold this subject after an email change at the provider.
    data: { name, ...(owner ? {} : { oidcSubject }) },
    select: publicAgent,
  });
}
