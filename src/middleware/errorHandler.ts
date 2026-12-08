import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "../config/logger.js";

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof ZodError) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: error.flatten() });
    return;
  }
  logger.error({ err: error }, "Unhandled request error");
  res.status(500).json({ error: "INTERNAL_ERROR" });
}
