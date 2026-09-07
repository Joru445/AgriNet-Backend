import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";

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
router.post("/", addFavoriteController);
router.delete("/", removeFavoriteController);

export default router;
