import { Router, type Request, type Response } from "express";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "../../config/prisma.js";
import { issueToken } from "../../middleware/auth.js";
import { restRateLimit } from "../../middleware/rateLimit.js";

const scrypt = promisify(scryptCallback);
const credentialsSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(8).max(128),
});

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHex, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export const authRouter = Router();

authRouter.post("/register", restRateLimit, async (req: Request, res: Response) => {
  const input = credentialsSchema.parse(req.body);
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) {
    res.status(409).json({ error: "EMAIL_EXISTS" });
    return;
  }
  const user = await prisma.user.create({
    data: { email: input.email, passwordHash: await hashPassword(input.password) },
  });
  res.status(201).json({ token: issueToken(user), user: { id: user.id, email: user.email } });
});

authRouter.post("/login", restRateLimit, async (req: Request, res: Response) => {
  const input = credentialsSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    res.status(401).json({ error: "INVALID_CREDENTIALS" });
    return;
  }
  res.json({ token: issueToken(user), user: { id: user.id, email: user.email } });
});
