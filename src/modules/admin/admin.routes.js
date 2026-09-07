import { Router } from "express";

import userRoutes from "./users/user.routes.js";
import farmerRoutes from "./farmers/farmer.routes.js";
import reportRoutes from "./reports/report.routes.js";
import productRoutes from "./products/product.routes.js";
import dashboardRoutes from "./dashboard/dashboard.routes.js";

const router = Router();

router.use("/dashboard", dashboardRoutes);
router.use("/users", userRoutes);
router.use("/farmers", farmerRoutes);
router.use("/reports", reportRoutes);
router.use("/products", productRoutes);

export default router;