import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Socket } from "socket.io";
import { checkSlidingWindow } from "../config/redis.js";
import { env } from "../config/env.js";

export const restRateLimit: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const identity = req.user?.sub ?? req.ip ?? "anonymous";
  const result = await checkSlidingWindow({
    key: `ratelimit:rest:${identity}:${req.path}`,
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
  });
  res.setHeader("X-RateLimit-Remaining", String(result.remaining));
  if (!result.allowed) {
    res.setHeader("Retry-After", String(Math.ceil(result.retryAfterMs / 1000)));
    res.status(429).json({ error: "RATE_LIMITED" });
    return;
  }
  next();
};

export async function socketRateLimit(
  socket: Socket,
  event: string,
): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const user = socket.data.user as { sub: string } | undefined;
  const identity = user?.sub ?? socket.id;
  return checkSlidingWindow({
    key: `ratelimit:socket:${identity}:${event}`,
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
  });
}
