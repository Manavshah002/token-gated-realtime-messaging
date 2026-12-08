import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Socket } from "socket.io";
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";

export interface AuthPayload {
  sub: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export function issueToken(user: { id: string; email: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const match = /^(\d+)(ms|s|m|h|d)$/.exec(env.JWT_EXPIRES_IN);
  const multipliers: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 };
  const ttl = match ? Number(match[1]) * (multipliers[match[2] ?? ""] ?? 1) : 15 * 60;
  const payload = Buffer.from(JSON.stringify({ email: user.email, sub: user.id, iat: now, exp: now + ttl })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  const signature = createHmac("sha256", env.JWT_SECRET).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

export function verifyToken(token: string): AuthPayload {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token");
  const [header, payloadPart, signature] = parts;
  if (!header || !payloadPart || !signature) throw new Error("Invalid token");
  const unsigned = `${header}.${payloadPart}`;
  const expected = createHmac("sha256", env.JWT_SECRET).update(unsigned).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error("Invalid signature");
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as Record<string, unknown>;
  if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
    throw new Error("Invalid token payload");
  }
  if (typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error("Expired token");
  }
  return { sub: payload.sub, email: payload.email };
}

export const requireAuth: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }
  try {
    req.user = verifyToken(authorization.slice(7));
    next();
  } catch {
    res.status(401).json({ error: "INVALID_TOKEN" });
  }
};

export function socketAuth(socket: Socket, next: (error?: Error) => void): void {
  const token =
    (typeof socket.handshake.auth.token === "string" && socket.handshake.auth.token) ||
    (typeof socket.handshake.headers.authorization === "string"
      ? socket.handshake.headers.authorization.replace(/^Bearer\s+/i, "")
      : "");
  try {
    socket.data.user = verifyToken(token);
    next();
  } catch {
    next(new Error("UNAUTHORIZED"));
  }
}
