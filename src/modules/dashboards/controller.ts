import { Router, type RequestHandler } from "express";
import { connection } from "../../configs/connection.config";
import { isAuthenticated } from "../../middlewares/auth.middleware";
import { logger } from "../../utils/logger.util";
import { createDashboards, DashboardError } from "./service";

const service = createDashboards(connection);

const handle = (work: (req: Parameters<RequestHandler>[0]) => Promise<unknown> | unknown): RequestHandler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (error instanceof DashboardError) {
      res.status(error.status).json({ success: false, code: error.code });
      return;
    }
    logger.error({ error }, "Dashboard request failed");
    res.status(500).json({ success: false, code: "DASHBOARD_FAILED" });
  }
};

export const dashboardRoutes = Router();
dashboardRoutes.use(isAuthenticated);
dashboardRoutes.get("/catalog", handle(req => service.catalog(req.user!)));
dashboardRoutes.post("/query", handle(req => service.run(req.user!, req.body)));
dashboardRoutes.get("/", handle(req => service.list(req.user!)));
dashboardRoutes.post("/", handle(req => service.create(req.user!, req.body)));
dashboardRoutes.get("/:id", handle(req => service.get(req.user!, req.params.id)));
dashboardRoutes.put("/:id", handle(req => service.update(req.user!, req.params.id, req.body)));
dashboardRoutes.delete("/:id", handle(req => service.remove(req.user!, req.params.id)));
