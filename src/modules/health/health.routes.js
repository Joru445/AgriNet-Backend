import { Router } from "express";

const router = Router();

// Cheap, side-effect-free liveness probe. Do NOT call Firebase Admin APIs
// (e.g. listUsers) here: that turned an unauthenticated endpoint into a
// quota-burning attack surface.
router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "AgriNet API is running",
    firebase: "configured",
  });
});

export default router;