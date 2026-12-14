import { Router, type RequestHandler } from "express";
import OpenAI from "openai";
import { connection } from "../../configs/connection.config";
import { isAuthenticated } from "../../middlewares/auth.middleware";
import { requirePlanFeature } from "../../middlewares/plan-feature.middleware";
import { checkAITokenLimit } from "../../middlewares/ai-limit.middleware";
import { logAIUsage } from "../../middlewares/ai-usage-log.middleware";
import { aiRateLimit } from "../../middlewares/ai-rate-limit.middleware";
import { meteredChat } from "../../services/ai-metering.service";
import { AIAccessError } from "../../utils/ai-context.util";
import { env } from "../../utils/env.util";
import { logger } from "../../utils/logger.util";
import { createPlanner, PlannerError, type Complete } from "./service";
import { AI_MODELS } from "@/config/ai-models";

/** One metered model call; the answer must be a JSON object. */
const complete: Complete = async messages => {
  if (!env.OPEN_AI) throw new PlannerError(503, "AI_PROVIDER_UNAVAILABLE");
  const client = new OpenAI({ apiKey: env.OPEN_AI, maxRetries: 0, timeout: 120_000 });
  const response = await meteredChat(client, { model: AI_MODELS.main, messages, response_format: { type: "json_object" }, max_tokens: 8000, temperature: 0.3 });
  const choice = response.choices[0];
  if (choice?.finish_reason !== "stop") throw new PlannerError(502, "INVALID_AI_OUTPUT");
  try { return JSON.parse(choice.message.content ?? ""); } catch { throw new PlannerError(502, "INVALID_AI_OUTPUT"); }
};

const service = createPlanner(connection, complete);

const handle = (work: (req: Parameters<RequestHandler>[0]) => Promise<unknown>): RequestHandler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (error instanceof PlannerError || error instanceof AIAccessError) {
      res.status(error.status).json({ success: false, code: error.code });
      return;
    }
    logger.error({ name: (error as Error)?.name, code: (error as { code?: string })?.code }, "Project planner request failed");
    res.status(500).json({ success: false, code: "PLANNER_FAILED" });
  }
};

export const projectPlannerRoutes = Router();
projectPlannerRoutes.use(isAuthenticated, requirePlanFeature("aiAssist"));
projectPlannerRoutes.get("/sources", handle(req => service.sources(req.user!)));
projectPlannerRoutes.post("/draft", aiRateLimit, checkAITokenLimit, logAIUsage, handle(req => service.draft(req.user!, req.body)));
projectPlannerRoutes.post("/schedule", handle(req => service.reschedule(req.user!, req.body)));
projectPlannerRoutes.post("/apply", handle(req => service.apply(req.user!, req.body)));
