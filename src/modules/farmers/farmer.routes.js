import { Router } from "express";
import { optionalAuthenticate } from "../../middleware/auth.middleware.js";

import {
  getFarmersController,
  getFarmerByIdController,
} from "./farmer.controller.js";

import farmerDashboardRoutes from "./dashboard/dashboard.routes.js";
import farmerMetricsRoutes from "./metrics/metrics.routes.js";
import farmerVerificationRoutes from "./verification/verification.routes.js";

const router = Router();

/*
 * ============================================================
 * PUBLIC FARMER PROFILES
 * ============================================================
 *
 * Public endpoints for browsing farmer profiles. The optional
 * authenticate middleware populates req.user when a valid token
 * is provided, enabling visibility filtering for private fields.
 */

router.use("/dashboard", farmerDashboardRoutes);
router.use("/dashboard", farmerMetricsRoutes);
router.use("/verification", farmerVerificationRoutes);

router.get("/", getFarmersController);

router.get("/:uid", optionalAuthenticate, getFarmerByIdController);

export default router;
