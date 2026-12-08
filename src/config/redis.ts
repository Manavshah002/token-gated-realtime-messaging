import { Redis } from "ioredis";
import { env } from "./env.js";

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: false,
});

export const redisPub = redis.duplicate();
export const redisSub = redis.duplicate();

export async function checkSlidingWindow(params: {
  key: string;
  windowMs: number;
  max: number;
}): Promise<{ allowed: boolean; remaining: number; retryAfterMs: number }> {
  const now = Date.now();
  const windowStart = now - params.windowMs;
  const member = `${now}:${Math.random().toString(36).slice(2)}`;
  const script = `
    redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
    local count = redis.call('ZCARD', KEYS[1])
    if count >= tonumber(ARGV[5]) then
      local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
      local oldestScore = oldest[2] or ARGV[2]
      local retry = math.max(0, tonumber(ARGV[4]) - (tonumber(ARGV[2]) - tonumber(oldestScore)))
      return {0, 0, retry}
    end
    redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
    redis.call('PEXPIRE', KEYS[1], ARGV[4])
    count = count + 1
    return {1, math.max(0, tonumber(ARGV[5]) - count), 0}
  `;
  const result = (await redis.eval(
    script,
    1,
    params.key,
    windowStart,
    now,
    member,
    params.windowMs,
    params.max,
  )) as [number, number, number];
  return {
    allowed: result[0] === 1,
    remaining: result[1],
    retryAfterMs: result[2],
  };
}
