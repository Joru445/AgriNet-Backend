import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
  requireVerifiedFarmer,
} from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  getMarketplaceController,
  getProductByIdController,
  getFarmerProductsController,
  createProductController,
  updateProductController,
  deleteProductController,
  toggleProductAvailabilityController,
  updateProductStockController,
  markProductAsAvailableController,
} from "./product.controller.js";

const router = Router();

const farmerAuth = [authenticate, requireActiveAccount, requireRole("farmer")];
const verifiedFarmerAuth = [...farmerAuth, requireVerifiedFarmer];
const writeLimit = rateLimit({ max: env.rateLimit.writeMax });
const deleteLimit = rateLimit({ max: env.rateLimit.destructiveMax });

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

router.post("/", ...verifiedFarmerAuth, writeLimit, createProductController);
router.patch("/:id", ...farmerAuth, writeLimit, updateProductController);
router.delete("/:id", ...farmerAuth, deleteLimit, deleteProductController);
router.patch("/:id/availability", ...farmerAuth, writeLimit, toggleProductAvailabilityController);
router.patch("/:id/stock", ...farmerAuth, writeLimit, updateProductStockController);
router.patch("/:id/mark-available", ...farmerAuth, writeLimit, markProductAsAvailableController);

export default router;
