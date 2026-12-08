import pino from "pino";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { redis, redisPub, redisSub } from "./redis.js";
import { env } from "./env.js";

export const logger = pino({
  level: env.NODE_ENV === "production" ? "info" : "debug",
  base: { service: "token-gated-realtime-messaging" },
  redact: ["req.headers.authorization", "password", "passwordHash"],
});

const eventLoopHistogram = monitorEventLoopDelay({ resolution: 10 });
eventLoopHistogram.enable();

setInterval(() => {
  const lagMs = Number(eventLoopHistogram.mean / 1_000_000);
  if (lagMs > 50) {
    logger.warn({ eventLoopLagMs: lagMs }, "Event loop lag detected");
  }
  eventLoopHistogram.reset();
}, 10_000).unref();

redis.on("error", (error) => {
  logger.error({ err: error, redis: "cache" }, "Redis connection error");
});
redisPub.on("error", (error) => {
  logger.error({ err: error, redis: "pub" }, "Redis connection error");
});
redisSub.on("error", (error) => {
  logger.error({ err: error, redis: "sub" }, "Redis connection error");
});
