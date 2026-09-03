import { Router } from "express";
import { adminAuth } from "../../config/firebase.js";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    await adminAuth.listUsers(1);

    res.status(200).json({
      success: true,
      message: "AgriNet API is running",
      firebase: "connected",
    });
  } catch (error) {
    next(error);
  }
});

export default router;