import { Router } from "express";
import * as subscriptionController from "@/controllers/user/subscription.controller";
import * as upgradeController from "@/controllers/user/upgradeplan.controller";
import { activateFreePlan } from "@/controllers/user/activateFreePlan.controller";
import { startTrial } from "@/controllers/user/startPlan.controller";
import { requireActiveSubscription } from "@/middlewares/subscription.middleware";
import { isAuthenticated } from "@/middlewares/auth.middleware";

const router = Router();

router.get(
  "/status",
  isAuthenticated,
  subscriptionController.getSubscriptionStatus
);

router.get("/plans", subscriptionController.getAvailablePlans);

// There is deliberately no route that changes the plan without payment: paid
// plans go through /upgrade (PayPal), free plans through /activate-free and
// trials through /start-trial.

router.post(
  "/cancel",
  isAuthenticated,
  subscriptionController.cancelSubscription
);

router.post("/activate-free", isAuthenticated, activateFreePlan as any);
router.post("/start-trial", isAuthenticated, startTrial);

router.post(
  "/upgrade/create-order",
  isAuthenticated,
  upgradeController.createUpgradeOrder
);
router.post(
  "/upgrade/capture-order",
  isAuthenticated,
  upgradeController.captureUpgradeOrder
);

router.use("/", requireActiveSubscription);

export default router;
