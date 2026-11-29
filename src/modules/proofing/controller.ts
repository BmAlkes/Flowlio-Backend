import { Router, type Request, type RequestHandler } from "express";
import { connection } from "../../configs/connection.config";
import { isAuthenticated } from "../../middlewares/auth.middleware";
import { uploadToCloudinary } from "../../utils/cloudinary.util";
import { logger } from "../../utils/logger.util";
import { createConversations, type Emit } from "../conversations/service";
import { createProofs, ProofError } from "./service";

const conversations = createConversations(connection);

const service = createProofs(connection, {
  upload: async dataUrl => {
    const result = await uploadToCloudinary(dataUrl, "proofs");
    const mimeType = dataUrl.slice(5, dataUrl.indexOf(";"));
    return { url: result.secure_url, pages: Number((result as { pages?: number }).pages) || 1, mimeType };
  },
  // The review shows up in the task or project conversation, so the client also gets the usual message email and realtime event.
  notify: async (actor, context, body, emit) => {
    const conversation = await conversations.forContext(actor, context);
    await conversations.post(actor, conversation.id, { body, visibility: "client" }, emit);
  },
});

const emitter = (req: Request): Emit => (userIds, event, payload) => {
  if (req.io && userIds.length) req.io.to(userIds).emit(event, payload);
};

const handle = (work: (req: Request) => Promise<unknown>): RequestHandler => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (error instanceof ProofError) {
      res.status(error.status).json({ success: false, code: error.code });
      return;
    }
    logger.error({ name: (error as Error)?.name, code: (error as { code?: string })?.code }, "Proof request failed");
    res.status(500).json({ success: false, code: "PROOF_FAILED" });
  }
};

export const proofRoutes = Router();
proofRoutes.use(isAuthenticated);
proofRoutes.get("/", handle(req => service.list(req.user!, req.query)));
proofRoutes.post("/", handle(req => service.create(req.user!, req.body)));
proofRoutes.get("/:id", handle(req => service.get(req.user!, req.params.id)));
proofRoutes.delete("/:id", handle(req => service.remove(req.user!, req.params.id)));
proofRoutes.post("/:id/versions", handle(req => service.newVersion(req.user!, req.params.id, req.body, emitter(req))));
proofRoutes.post("/:id/send", handle(req => service.send(req.user!, req.params.id, emitter(req))));
proofRoutes.post("/:id/decision", handle(req => service.decide(req.user!, req.params.id, req.body, emitter(req))));
proofRoutes.post("/:id/comments", handle(req => service.comment(req.user!, req.params.id, req.body)));
proofRoutes.patch("/:id/comments/:commentId", handle(req => service.setStatus(req.user!, req.params.id, req.params.commentId, req.body)));
proofRoutes.post("/:id/comments/:commentId/task", handle(req => service.toTask(req.user!, req.params.id, req.params.commentId)));
