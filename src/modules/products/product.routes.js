import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../middleware/authorization.middleware.js";

import {
  getMarketplaceController,
  getProductByIdController,
  getFarmerProductsController,
  createProductController,
  updateProductController,
  deleteProductController,
  toggleProductAvailabilityController,
  updateProductStockController,
} from "./product.controller.js";

const router = Router();

const farmerAuth = [authenticate, requireActiveAccount, requireRole("farmer")];

/*
 * ============================================================
 * READ (public)
 * ============================================================
 */

router.get("/marketplace", getMarketplaceController);
router.get("/farmer/:farmerId", getFarmerProductsController);
router.get("/:id", getProductByIdController);

/*
 * ============================================================
 * WRITE (farmer only)
 * ============================================================
 */

router.post("/", ...farmerAuth, createProductController);
router.patch("/:id", ...farmerAuth, updateProductController);
router.delete("/:id", ...farmerAuth, deleteProductController);
router.patch("/:id/availability", ...farmerAuth, toggleProductAvailabilityController);
router.patch("/:id/stock", ...farmerAuth, updateProductStockController);

export default router;
