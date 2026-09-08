import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import {
  listTransactions,
  getTransaction,
  getSummary,
} from "./transaction.controller.js";

const router = Router();

const adminGuard = [authenticate, requireActiveAccount, requireRole("admin")];

router.get("/summary", ...adminGuard, getSummary);

router.get("/", ...adminGuard, listTransactions);

router.get("/:id", ...adminGuard, getTransaction);

export default router;
