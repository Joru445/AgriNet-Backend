import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";

import {
  getFarmersController,
  getFarmerByIdController,
} from "./farmer.controller.js";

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

router.get("/", getFarmersController);

router.get("/:uid", authenticate, getFarmerByIdController);

export default router;
