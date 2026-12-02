import { Router, type RequestHandler } from "express";
import { connection } from "../../configs/connection.config";
import { isAuthenticated } from "../../middlewares/auth.middleware";
import { throttle } from "../../middlewares/throttle.middleware";
import { logger } from "../../utils/logger.util";
import { BriefingError, createBriefings } from "./service";

const service = createBriefings(connection);

const handle = (work: (req: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (error instanceof BriefingError) {
      res.status(error.status).json({ success: false, code: error.code });
      return;
    }
    logger.error({ error }, "Briefing request failed");
    res.status(500).json({ success: false, code: "BRIEFING_FAILED" });
  }
};

/** Public form: anyone with the link, no account. Submissions are rate limited per address. */
export const publicBriefingRoutes = Router();
publicBriefingRoutes.get("/:orgSlug/:formSlug", handle(req => service.publicForm(req.params.orgSlug, req.params.formSlug)));
publicBriefingRoutes.post(
  "/:orgSlug/:formSlug",
  throttle({ keyPrefix: "briefing-submit", points: 5, duration: 600, blockDuration: 600, errorMessage: "Too many submissions" }) as RequestHandler,
  handle(req => service.submit(req.params.orgSlug, req.params.formSlug, req.body)),
);

export const briefingRoutes = Router();
briefingRoutes.use(isAuthenticated);
briefingRoutes.get("/", handle(req => service.list(req.user!)));
briefingRoutes.post("/", handle(req => service.create(req.user!, req.body)));
// Before "/:id", so "responses" is not read as a form id.
briefingRoutes.get("/responses/:responseId", handle(req => service.response(req.user!, req.params.responseId)));
briefingRoutes.patch("/responses/:responseId", handle(req => service.updateResponse(req.user!, req.params.responseId, req.body)));
briefingRoutes.post("/responses/:responseId/lead", handle(req => service.createLead(req.user!, req.params.responseId)));
briefingRoutes.get("/:id", handle(req => service.get(req.user!, req.params.id)));
briefingRoutes.put("/:id", handle(req => service.update(req.user!, req.params.id, req.body)));
briefingRoutes.delete("/:id", handle(req => service.remove(req.user!, req.params.id)));
briefingRoutes.get("/:id/responses", handle(req => service.responses(req.user!, req.params.id)));
