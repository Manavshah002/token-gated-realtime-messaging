import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import request from "supertest";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { redis, redisPub, redisSub } from "../src/config/redis.js";
import { issueToken } from "../src/middleware/auth.js";
import { checkSlidingWindow } from "../src/config/redis.js";
import { createRealtimeServer } from "../src/realtime/socket.js";

let http1: HttpServer;
let http2: HttpServer;
let port1: number;
let port2: number;
let baseEmail: string;
let ownerToken: string;
let memberToken: string;
let ownerId: string;
let memberId: string;
let channelId: string;

beforeAll(async () => {
  await prisma.notification.deleteMany();
  await prisma.message.deleteMany();
  await prisma.accessPass.deleteMany();
  await prisma.channel.deleteMany();
  await prisma.user.deleteMany();

  baseEmail = `test-${Date.now()}@example.com`;
  const owner = await prisma.user.create({ data: { email: `owner-${baseEmail}`, passwordHash: "hash" } });
  const member = await prisma.user.create({ data: { email: `member-${baseEmail}`, passwordHash: "hash" } });
  ownerId = owner.id;
  memberId = member.id;
  ownerToken = issueToken(owner);
  memberToken = issueToken(member);

  const channel = await prisma.channel.create({
    data: {
      name: "Private test channel",
      creatorId: ownerId,
      accessPasses: { create: { userId: ownerId, kind: "OWNER", active: true } },
    },
  });
  channelId = channel.id;
});

afterAll(async () => {
  await prisma.$disconnect();
  redisPub.disconnect();
  redisSub.disconnect();
  await redis.quit();
  http1?.close();
  http2?.close();
});

describe("token-gated access", () => {
  it("denies access without a pass and approves an active pass", async () => {
    const app = createApp();
    const denied = await request(app)
      .get(`/api/messages/${channelId}`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(denied.status).toBe(403);

    await prisma.accessPass.create({
      data: { channelId, userId: memberId, kind: "SUBSCRIPTION", active: true },
    });
    const approved = await request(app)
      .get(`/api/messages/${channelId}`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(approved.status).toBe(200);
  });
});

describe("cursor pagination", () => {
  it("orders newest first and returns only compact fields", async () => {
    await prisma.accessPass.upsert({
      where: { userId_channelId: { userId: memberId, channelId } },
      update: { active: true, expiresAt: null },
      create: { userId: memberId, channelId, kind: "SUBSCRIPTION", active: true },
    });
    await prisma.message.createMany({
      data: [
        { channelId, senderId: ownerId, content: "first", createdAt: new Date("2025-01-01T00:00:00Z") },
        { channelId, senderId: ownerId, content: "second", createdAt: new Date("2025-01-02T00:00:00Z") },
        { channelId, senderId: memberId, content: "third", createdAt: new Date("2025-01-03T00:00:00Z") },
      ],
    });
    const app = createApp();
    const first = await request(app)
      .get(`/api/messages/${channelId}?limit=2`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.items[0].c).toBe("third");
    expect(Object.keys(first.body.items[0]).sort()).toEqual(["c", "id", "s", "ts"]);
    expect(first.body.nextCursor).toBeTypeOf("string");

    const second = await request(app)
      .get(`/api/messages/${channelId}?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)
      .set("Authorization", `Bearer ${memberToken}`);
    expect(second.status).toBe(200);
    expect(second.body.items[0].c).toBe("first");
  });
});

describe("Redis sliding-window rate limiting", () => {
  it("allows the limit then rejects subsequent requests", async () => {
    await redis.del("ratelimit:test:integration");
    for (let index = 0; index < 3; index++) {
      const result = await checkSlidingWindow({
        key: "ratelimit:test:integration",
        windowMs: 10_000,
        max: 3,
      });
      expect(result.allowed).toBe(true);
    }
    const blocked = await checkSlidingWindow({
      key: "ratelimit:test:integration",
      windowMs: 10_000,
      max: 3,
    });
    expect(blocked.allowed).toBe(false);
  });
});

describe("cross-instance Socket.IO broadcast", () => {
  it("broadcasts a message from one instance to a client on another via Redis Pub/Sub", async () => {
    await redis.del("ratelimit:socket:*");
    http1 = createHttpServer();
    http2 = createHttpServer();
    createRealtimeServer(http1);
    createRealtimeServer(http2);
    await new Promise<void>((resolve) => http1.listen(0, "127.0.0.1", resolve));
    await new Promise<void>((resolve) => http2.listen(0, "127.0.0.1", resolve));
    port1 = (http1.address() as { port: number }).port;
    port2 = (http2.address() as { port: number }).port;

    const sender = createClient(`http://127.0.0.1:${port1}`, { auth: { token: memberToken }, transports: ["websocket"] });
    const receiver = createClient(`http://127.0.0.1:${port2}`, { auth: { token: memberToken }, transports: ["websocket"] });
    await Promise.all([
      new Promise<void>((resolve) => sender.on("connect", resolve)),
      new Promise<void>((resolve) => receiver.on("connect", resolve)),
    ]);

    await Promise.all([
      new Promise<void>((resolve) => {
        sender.emit("join_channel", channelId);
        sender.on("join_approved", () => resolve());
      }),
      new Promise<void>((resolve) => {
        receiver.emit("join_channel", channelId);
        receiver.on("join_approved", () => resolve());
      }),
    ]);

    const received = new Promise<Record<string, unknown>>((resolve) => receiver.on("message", resolve));
    sender.emit("send_message", { channelId, content: "cross-instance hello" });
    const message = await received;
    expect(message.c).toBe("cross-instance hello");
    expect(Object.keys(message).sort()).toEqual(["c", "id", "s", "ts"]);
    sender.close();
    receiver.close();
  });
});
