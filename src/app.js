import express from "express";
import { randomUUID } from "node:crypto";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

import { env } from "./config/env.js";

import healthRoutes from "./modules/health/health.routes.js";
import authRoutes from "./modules/auth/auth.routes.js";
import webauthnRoutes from "./modules/webauthn/webauthn.routes.js";

import adminRoutes from "./modules/admin/admin.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import productRoutes from "./modules/products/product.routes.js";
import inquiryRoutes from "./modules/inquiries/inquiry.routes.js";
import conversationRoutes from "./modules/conversations/conversation.routes.js";
import messageRoutes from "./modules/messages/message.routes.js";
import notificationRoutes from "./modules/notifications/notification.routes.js";
import pushRoutes from "./modules/push/push.routes.js";
import reviewRoutes from "./modules/reviews/review.routes.js";
import farmerRoutes from "./modules/farmers/farmer.routes.js";
import favoriteRoutes from "./modules/favorites/favorite.routes.js";
import groupRoutes from "./modules/groups/group.routes.js";
import sessionRoutes from "./modules/sessions/session.routes.js";

import { rateLimit } from "./middleware/rate-limit.middleware.js";
import { notFound } from "./middleware/not-found.middleware.js";
import { errorHandler } from "./middleware/error.middleware.js";

const app = express();

app.use(helmet());

// Request tracing; exclude query strings, bodies, tokens, and private identifiers.
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader("X-Request-ID", req.requestId);
  const startedAt = Date.now();
  res.on("finish", () => {
    if (req.path.startsWith("/api/health") || req.path.startsWith("/api/v1/health")) return;
    console.info(JSON.stringify({
      event: "http_request", id: req.requestId,
      method: req.method, path: req.path,
      status: res.statusCode, durationMs: Date.now() - startedAt,
    }));
  });
  next();
});

const corsOptions = {
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-AgriNet-Session"],
};

if (env.cors.origins.length > 0) {
  corsOptions.origin = (origin, callback) => {
    if (!origin || env.cors.origins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  };
} else {
  corsOptions.origin = false;
}

app.use(cors(corsOptions));
app.use(express.json());

if (env.nodeEnv === "development") {
  app.use(morgan("dev"));
}

// ── Health / Auth / WebAuthn (kept at both /api and /api/v1 for
// external tooling compatibility — monitoring, health checks, etc.)
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/webauthn", webauthnRoutes);
app.use("/api/v1/health", healthRoutes);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/webauthn", webauthnRoutes);

// ── Application resources (v1 only) ─────────────────────────────
app.use("/api/v1/admin", rateLimit({ max: env.rateLimit.max }), adminRoutes);
app.use("/api/v1/me/sessions", sessionRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/products", productRoutes);
app.use("/api/v1/inquiries", inquiryRoutes);
app.use("/api/v1/conversations", conversationRoutes);
app.use("/api/v1/messages", messageRoutes);
app.use("/api/v1/notifications", notificationRoutes);
app.use("/api/v1/push", pushRoutes);
app.use("/api/v1/reviews", reviewRoutes);
app.use("/api/v1/farmers", farmerRoutes);
app.use("/api/v1/favorites", favoriteRoutes);
app.use("/api/v1/groups", groupRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
