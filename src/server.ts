import { createServer } from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { prisma } from "./config/prisma.js";
import { redis } from "./config/redis.js";
import { createRealtimeServer } from "./realtime/socket.js";

const app = createApp();
const httpServer = createServer(app);
const io = createRealtimeServer(httpServer);

httpServer.listen(env.PORT, "0.0.0.0", () => {
  logger.info({ port: env.PORT, environment: env.NODE_ENV }, "API server started");
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Graceful shutdown started");
  io.close();
  httpServer.close();
  await Promise.all([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
