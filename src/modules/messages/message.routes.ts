import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { requireAuth } from "../../middleware/auth.js";
import { restRateLimit } from "../../middleware/rateLimit.js";
import { hasActiveAccess } from "../channels/access.js";

export const messageRouter = Router();
messageRouter.use(requireAuth);

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const decoded = Buffer.from(cursor, "base64url").toString("utf8");
  const separator = decoded.lastIndexOf("|");
  if (separator < 1) throw new Error("INVALID_CURSOR");
  const createdAt = new Date(decoded.slice(0, separator));
  const id = decoded.slice(separator + 1);
  if (Number.isNaN(createdAt.getTime()) || !id) throw new Error("INVALID_CURSOR");
  return { createdAt, id };
}

messageRouter.get("/:channelId", restRateLimit, async (req: Request, res: Response) => {
  const channelId = String(req.params.channelId);
  const userId = req.user?.sub;
  if (!userId) throw new Error("Missing authenticated user");
  if (!(await hasActiveAccess(userId, channelId))) {
    res.status(403).json({ error: "CHANNEL_ACCESS_DENIED" });
    return;
  }
  const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().optional() }).parse(req.query);

  let where: Prisma.MessageWhereInput = { channelId };
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    where = {
      AND: [
        { channelId },
        {
          OR: [
            { createdAt: { lt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { lt: cursor.id } },
          ],
        },
      ],
    };
  }

  const rows = await prisma.message.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.limit + 1,
    select: { id: true, content: true, createdAt: true, senderId: true },
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page.at(-1);
  res.json({
    items: page.map((message) => ({
      id: message.id,
      c: message.content,
      ts: message.createdAt.toISOString(),
      s: message.senderId,
    })),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
  });
});
