import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  listFavoritesController,
  addFavoriteController,
  removeFavoriteController,
  getFavoriteIdsController,
  checkFavoriteController,
} from "./favorite.controller.js";

const router = Router();

router.use(authenticate, requireActiveAccount);

router.get("/", listFavoritesController);
router.get("/ids", getFavoriteIdsController);
router.get("/check", checkFavoriteController);
router.post("/", rateLimit({ max: env.rateLimit.writeMax }), addFavoriteController);
router.delete("/", rateLimit({ max: env.rateLimit.writeMax }), removeFavoriteController);

export default router;
