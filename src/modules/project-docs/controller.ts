import { Router, type RequestHandler } from "express";
import { connection } from "../../configs/connection.config";
import { isAuthenticated } from "../../middlewares/auth.middleware";
import { logger } from "../../utils/logger.util";
import { createProjectDocs, DocError } from "./service";

const service = createProjectDocs(connection);

const handle = (work: (req: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (error instanceof DocError) {
      res.status(error.status).json({ success: false, code: error.code });
      return;
    }
    logger.error({ error }, "Project docs request failed");
    res.status(500).json({ success: false, code: "DOCS_FAILED" });
  }
};

export const projectDocRoutes = Router();
projectDocRoutes.use(isAuthenticated);
projectDocRoutes.get("/projects/:projectId", handle(req => service.list(req.user!, req.params.projectId)));
projectDocRoutes.post("/projects/:projectId", handle(req => service.create(req.user!, req.params.projectId, req.body)));
projectDocRoutes.get("/:id", handle(req => service.get(req.user!, req.params.id)));
projectDocRoutes.put("/:id", handle(req => service.save(req.user!, req.params.id, req.body)));
projectDocRoutes.patch("/:id/move", handle(req => service.move(req.user!, req.params.id, req.body)));
projectDocRoutes.delete("/:id", handle(req => service.remove(req.user!, req.params.id)));
projectDocRoutes.get("/:id/versions", handle(req => service.versions(req.user!, req.params.id)));
projectDocRoutes.get("/:id/versions/:versionId", handle(req => service.version(req.user!, req.params.id, req.params.versionId)));
projectDocRoutes.post("/:id/versions/:versionId/restore", handle(req => service.restore(req.user!, req.params.id, req.params.versionId, req.body)));
