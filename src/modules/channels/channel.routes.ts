import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { requireAuth } from "../../middleware/auth.js";
import { restRateLimit } from "../../middleware/rateLimit.js";

export const channelRouter = Router();
channelRouter.use(requireAuth);

channelRouter.post("/", restRateLimit, async (req: Request, res: Response) => {
  const input = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
  const creatorId = req.user?.sub;
  if (!creatorId) throw new Error("Missing authenticated user");
  const channel = await prisma.channel.create({
    data: {
      name: input.name,
      creatorId,
      isPrivate: true,
      accessPasses: { create: { userId: creatorId, kind: "OWNER", active: true } },
    },
  });
  res.status(201).json({ id: channel.id, name: channel.name, isPrivate: channel.isPrivate });
});

channelRouter.post("/:channelId/access/:userId", restRateLimit, async (req: Request, res: Response) => {
  const input = z
    .object({ kind: z.enum(["OWNER", "SUBSCRIPTION"]).default("SUBSCRIPTION"), expiresAt: z.string().datetime().optional() })
    .parse(req.body);
  const channelId = String(req.params.channelId);
  const userId = String(req.params.userId);
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) {
    res.status(404).json({ error: "CHANNEL_NOT_FOUND" });
    return;
  }
  if (channel.creatorId !== req.user?.sub) {
    res.status(403).json({ error: "NOT_CHANNEL_OWNER" });
    return;
  }
  const pass = await prisma.accessPass.upsert({
    where: { userId_channelId: { userId, channelId: channel.id } },
    update: { kind: input.kind, active: true, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null },
    create: {
      kind: input.kind,
      active: true,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      userId,
      channelId: channel.id,
    },
  });
  res.status(201).json({ id: pass.id, kind: pass.kind, active: pass.active, expiresAt: pass.expiresAt });
});

channelRouter.delete("/:channelId/access/:userId", restRateLimit, async (req: Request, res: Response) => {
  const channelId = String(req.params.channelId);
  const userId = String(req.params.userId);
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) {
    res.status(404).json({ error: "CHANNEL_NOT_FOUND" });
    return;
  }
  if (channel.creatorId !== req.user?.sub) {
    res.status(403).json({ error: "NOT_CHANNEL_OWNER" });
    return;
  }
  await prisma.accessPass.updateMany({
    where: { channelId: channel.id, userId },
    data: { active: false },
  });
  res.status(204).send();
});
