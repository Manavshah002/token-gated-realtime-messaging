import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { authRouter } from "./modules/auth/auth.routes.js";
import { channelRouter } from "./modules/channels/channel.routes.js";
import { messageRouter } from "./modules/messages/message.routes.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { logger } from "./config/logger.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(pinoHttp({ logger }));
  app.use(express.json({ limit: "1mb" }));
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRouter);
  app.use("/api/channels", channelRouter);
  app.use("/api/messages", messageRouter);
  app.use(errorHandler);
  return app;
}
