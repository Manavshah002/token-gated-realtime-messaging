import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { z } from "zod";
import { redisPub, redisSub } from "../config/redis.js";
import { logger } from "../config/logger.js";
import { prisma } from "../config/prisma.js";
import { socketAuth } from "../middleware/auth.js";
import { socketRateLimit } from "../middleware/rateLimit.js";
import { hasActiveAccess } from "../modules/channels/access.js";

export function createRealtimeServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    transports: ["websocket", "polling"],
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });
  io.adapter(createAdapter(redisPub, redisSub));
  io.use(socketAuth);

  io.on("connection", (socket) => {
    socket.on("join_channel", async (rawChannelId: unknown) => {
      const parsed = z.string().cuid().safeParse(rawChannelId);
      if (!parsed.success) {
        socket.emit("error_event", { code: "INVALID_CHANNEL" });
        return;
      }
      const user = socket.data.user as { sub: string };
      if (!(await hasActiveAccess(user.sub, parsed.data))) {
        socket.emit("join_denied", { channelId: parsed.data });
        return;
      }
      await socket.join(`channel:${parsed.data}`);
      socket.emit("join_approved", { channelId: parsed.data });
    });

    socket.on("send_message", async (payload: unknown) => {
      const parsed = z.object({ channelId: z.string().cuid(), content: z.string().trim().min(1).max(4000) }).safeParse(payload);
      if (!parsed.success) {
        socket.emit("error_event", { code: "VALIDATION_ERROR" });
        return;
      }
      const user = socket.data.user as { sub: string };
      const limit = await socketRateLimit(socket, "send_message");
      if (!limit.allowed) {
        socket.emit("rate_limited", { retryAfterMs: limit.retryAfterMs });
        return;
      }
      if (!(await hasActiveAccess(user.sub, parsed.data.channelId))) {
        socket.emit("join_denied", { channelId: parsed.data.channelId });
        return;
      }
      const room = `channel:${parsed.data.channelId}`;
      const rooms = io.sockets.adapter.rooms.get(room);
      if (!rooms?.has(socket.id)) {
        socket.emit("join_required", { channelId: parsed.data.channelId });
        return;
      }
      const message = await prisma.message.create({
        data: {
          channelId: parsed.data.channelId,
          senderId: user.sub,
          content: parsed.data.content,
        },
        select: { id: true, content: true, createdAt: true, senderId: true },
      });
      const compact = {
        id: message.id,
        c: message.content,
        ts: message.createdAt.toISOString(),
        s: message.senderId,
      };
      io.to(room).emit("message", compact);
      io.to(room).emit("notification", {
        type: "NEW_MESSAGE",
        channelId: parsed.data.channelId,
        messageId: message.id,
      });

      const passes = await prisma.accessPass.findMany({
        where: { channelId: parsed.data.channelId, active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        select: { userId: true },
      });
      await prisma.notification.createMany({
        data: passes
          .filter((pass) => pass.userId !== user.sub)
          .map((pass) => ({
            userId: pass.userId,
            type: "NEW_MESSAGE",
            payload: { channelId: parsed.data.channelId, messageId: message.id },
          })),
        skipDuplicates: true,
      });
      for (const pass of passes) {
        if (pass.userId !== user.sub) io.to(`user:${pass.userId}`).emit("notification", { type: "NEW_MESSAGE", channelId: parsed.data.channelId });
      }
    });

    socket.on("disconnect", (reason) => {
      logger.debug({ socketId: socket.id, reason }, "Socket disconnected");
    });
  });

  io.engine.on("connection_error", (error) => {
    logger.error({ code: error.code, message: error.message, context: error.context }, "Socket.IO connection error");
  });
  return io;
}
