import { Router } from "express";
import {
  createSinglePlan,
  getAllPlans,
  getPublicPlans,
  upsertPlan,
  deletePlan,
  deleteCustomFeatures,
} from "@/controllers/super admin/plans";
import { isAuthenticated } from "@/middlewares/auth.middleware";
import { requireSuperOrSubAdmin } from "@/middlewares/role.middleware";

// Reading plans is open to signed-in users (signup, checkout, pricing);
// changing them is for the Flowlio team only.
const staffOnly = [isAuthenticated, requireSuperOrSubAdmin];

const router = Router();

router.get("/public/getallplans", getPublicPlans as any);

router.post("/create_singleplan", ...staffOnly, createSinglePlan as any);

router.get("/getallplans", isAuthenticated, getAllPlans as any);

router.post("/upsert", ...staffOnly, upsertPlan as any);

router.delete("/features/delete", ...staffOnly, deleteCustomFeatures as any);

router.delete("/:id", ...staffOnly, deletePlan as any);

export default router;
