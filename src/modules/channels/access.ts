import { prisma } from "../../config/prisma.js";

export async function hasActiveAccess(userId: string, channelId: string): Promise<boolean> {
  const pass = await prisma.accessPass.findUnique({
    where: { userId_channelId: { userId, channelId } },
    select: { active: true, expiresAt: true },
  });
  if (!pass?.active) return false;
  return !pass.expiresAt || pass.expiresAt.getTime() > Date.now();
}
