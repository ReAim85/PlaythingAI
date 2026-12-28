import { Router } from "express";

// Stub: implemented in the next step (docs/product/API.md).
const router = Router();
export function webhookHandler(_req, res) {
  res.status(503).json({ success: false, error: "Payments are not set up yet.", code: "payments_disabled" });
}
export default router;
