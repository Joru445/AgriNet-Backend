import express from "express";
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

import { notFound } from "./middleware/not-found.middleware.js";
import { errorHandler } from "./middleware/error.middleware.js";

const app = express();

app.use(helmet());

const corsOptions = {
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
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

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/webauthn", webauthnRoutes);

app.use("/api/admin", adminRoutes);
app.use("/api/users", userRoutes);
app.use("/api/products", productRoutes);
app.use("/api/inquiries", inquiryRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/farmers", farmerRoutes);
app.use("/api/favorites", favoriteRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;