import { Router } from "express";

import userRoutes from "./users/user.routes.js";
import farmerRoutes from "./farmers/farmer.routes.js";
import reportRoutes from "./reports/report.routes.js";
import productRoutes from "./products/product.routes.js";
import transactionRoutes from "./transactions/transaction.routes.js";
import dashboardRoutes from "./dashboard/dashboard.routes.js";
import metricsRoutes from "./metrics/metrics.routes.js";
import verificationRoutes from "./verifications/verification.routes.js";
import auditRoutes from "./audit/audit.routes.js";

const router = Router();

router.use("/dashboard", dashboardRoutes);
router.use("/dashboard", metricsRoutes);
router.use("/users", userRoutes);
router.use("/farmers", farmerRoutes);
router.use("/farmer-verifications", verificationRoutes);
router.use("/reports", reportRoutes);
router.use("/products", productRoutes);
router.use("/transactions", transactionRoutes);
router.use("/audit", auditRoutes);

export default router;