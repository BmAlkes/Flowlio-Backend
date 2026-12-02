import { runReleaseMigrations } from "./utils/release-migrations.util";
// Only register module-alias when running compiled code (npm start); in dev ts-node-dev uses tsconfig-paths for @/
if (__dirname.includes("dist")) {
  require("module-alias/register");
}
import { scenarioRoutes } from './modules/scenarios/controller';
import { clientPendingRoutes } from './modules/client-pending/controller';
import workflowsRoutes from "./routes/workflows.routes";
import attentionRoutes from "./routes/attention.routes";
import auditRoutes from "./routes/audit.routes";
import capacityRoutes from "./routes/capacity.routes";
import observabilityRoutes from "./routes/observability.routes";
import { observeRequest } from "./middlewares/observability.middleware";
import { startTelemetryFlush } from "./modules/observability/runtime";
import { assignSocketToReqIO } from "@/middlewares/socket.middleware";
import { connAuthBridge } from "@/middlewares/socket.middleware";
import { connection } from "./configs/connection.config";
import { throttle } from "./middlewares/throttle.middleware";
import { registerEvents } from "@/utils/registerevents.util";
import { authActivityMiddleware } from "@/middlewares/auth-activity.middleware";
import superAdminRoutes from "./routes/superadmin.routes";
import blogRoutes from "./routes/blog.routes";
import userProfileRoutes from "./routes/userprofile.routes";
import unknownRoutes from "@/routes/unknown.routes";
import { swagger } from "@/configs/swagger.config";
import { toNodeHandler } from "better-auth/node";
import { logger } from "@/utils/logger.util";
import cors, { CorsOptions } from "cors";
import cookieParser from "cookie-parser";
import { env } from "./utils/env.util";
import { createServer } from "http";
import { Server } from "socket.io";
import "@/types/declaration.types";
import { auth } from "./lib/auth";
import { config } from "dotenv";
import express from "express";
import morgan from "morgan";
import helmet from "helmet";
import organizationRoutes from "./routes/organization.routes";
import paymentRoutes from "./routes/payment.routes";
import subscriptionRoutes from "./routes/subscription.routes";
import clientRoutes from "./routes/client.routes";
import { portalInvitationRoutes } from './modules/portal-invitations/controller';
import projectRoutes from "./routes/project.routes";
import taskRoutes from "./routes/task.routes";
import calendarEventsRoutes from "./routes/calendar-events.routes";
import paymentLinksRoutes from "./routes/payment-links.routes";
import invoicesRoutes from "./routes/invoices.routes";
import revenueRoutes from "./routes/revenue.routes";
import universalSupportTicketRoutes from "./routes/universalsupportticket.routes";
import viewerRoutes from "./routes/viewer.routes";
import googleCalendarRoutes from "./routes/googleCalendar.routes";
import { googleCalendarWebhook } from "./modules/google-calendar";
import { whatsappRoutes, whatsappWebhook, whatsappWebhookVerify } from "./modules/whatsapp";
import aiRoutes from "./routes/ai.routes";
import aiMonitoringRoutes from "./routes/ai-monitoring.routes";
import webhookRoutes from "./routes/webhook.routes";
import notificationRoutes from "./routes/notifications.routes";
import newsletterRoutes from "./routes/newsletter.routes";
import customFieldsRoutes from "./routes/custom-fields.routes";
import { whiteboardRoutes } from "./modules/whiteboards/controller";
import { dashboardRoutes } from "./modules/dashboards/controller";
import { projectPlannerRoutes } from "./modules/project-planner/controller";
import { proofRoutes } from "./modules/proofing/controller";
import { briefingRoutes, publicBriefingRoutes } from "./modules/briefings/controller";
import { projectDocRoutes } from "./modules/project-docs/controller";
import { clientReportRoutes, publicClientReportRoutes } from "./modules/client-reports/controller";
import { taskAutomationRoutes } from "./modules/task-automations/controller";
import { mondayRoutes } from "./modules/monday/controller";
import { conversationRoutes } from "./modules/conversations/controller";
import fileRoutes from "./routes/file.routes";
import leadsRoutes from "./routes/leads.routes";
import reportsRoutes from "./routes/reports.routes";
import proposalsRoutes from "./routes/proposals.routes";
import onboardingRoutes from "./routes/onboarding.routes";
import crmRoutes from "./routes/crm.routes";
import automationsRoutes from "./routes/automations.routes";
import signupFeedbackRoutes from "./routes/signupfeedback.routes";

config();
const app = express();
// Railway's edge proxy is the one hop in front of the app: trust it so req.ip is the visitor's
// address (from X-Forwarded-For) instead of the proxy's, which every user shared.
app.set("trust proxy", 1);
const httpServer = createServer(app);
const port = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";
const isRailway =
  process.env.RAILWAY_ENVIRONMENT === "production" ||
  !!process.env.RAILWAY_PROJECT_ID;

const corsOptions: CorsOptions = {
  exposedHeaders: ["X-Request-Id", "X-App-Version"],
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps or curl requests)
    if (!origin) return callback(null, true);

    const frontendDomain = env.FRONTEND_DOMAIN;
    const allowedOrigins = [
      frontendDomain,
      frontendDomain.endsWith("/")
        ? frontendDomain.slice(0, -1)
        : frontendDomain,
      frontendDomain.endsWith("/") ? frontendDomain : frontendDomain + "/",
      ...((!isProduction && !isRailway) ? [
        "http://localhost:3000",
        "http://localhost:4000",
        "http://localhost:4001",
      ] : []),
      "https://flowlioapp.com",
      "https://flowlioapp.com/",
    ];

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    logger.info(`CORS blocked origin: ${origin}`);
    logger.info(`Allowed domains: ${allowedOrigins.join(", ")}`);
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "Cache-Control",
    "Pragma",
  ],
};

const io = new Server(httpServer, {
  cors: corsOptions,
});

swagger(app);
app.use(helmet());
io.on("connection", registerEvents);
app.use(express.static("public"));
app.use(assignSocketToReqIO(io));
app.use(express.static("dist"));
app.use("/api/signup-feedback", signupFeedbackRoutes);
app.use(cors(corsOptions));
app.use(cookieParser());
app.use("/api", observeRequest);
startTelemetryFlush();
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});
io.use(connAuthBridge);

app.use(morgan(":method :status :response-time ms"));

// Add request logging for auth endpoints (only in development)
if (!isProduction && !isRailway) {
  app.use("/api/auth", (req, _, next) => {
    logger.info(`Auth request: ${req.method} ${req.path}`);
    logger.info(`Origin: ${req.headers.origin}`);
    next();
  });
}

// Comprehensive health check endpoint
app.get("/api/health", async (_, res) => {
  const health = {
    status: "healthy",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    runtime: { node: process.versions.node },
    memory: {
      used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
      unit: "MB",
    },
    database: "checking",
  };

  try {
    const { connection } = await import("@/configs/connection.config");
    const client = await connection.connect();
    await client.query("SELECT NOW()");
    client.release();

    health.database = "connected";
    res.json(health);
  } catch (error) {
    logger.error("Database health check failed:", error);
    health.status = "unhealthy";
    health.database = "disconnected";
    res.status(503).json({
      ...health,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

// Legacy database health check endpoint (for backward compatibility)
app.get("/api/health/db", async (_, res) => {
  try {
    const { connection } = await import("@/configs/connection.config");
    const client = await connection.connect();
    await client.query("SELECT NOW()");
    client.release();

    res.json({
      status: "healthy",
      database: "connected",
      timestamp: new Date().toISOString(),
      message: "Database connection successful",
    });
  } catch (error) {
    logger.error("Database health check failed:", error);
    res.status(503).json({
      status: "unhealthy",
      database: "disconnected",
      timestamp: new Date().toISOString(),
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

// AJ-03: Normalize signup response to prevent user enumeration
app.use("/api/auth/sign-up", (_req, res, next) => {
  const originalJson = res.json.bind(res);
  (res as any).json = function (body: any) {
    if (body?.code === "USER_ALREADY_EXISTS") {
      res.statusCode = 200;
      return originalJson({
        success: true,
        message: "If this email is valid, you will receive a confirmation email shortly.",
      });
    }
    return originalJson(body);
  };
  next();
});

// Mount better-auth handler with activity logging wrapper
// throttle is applied inline because the auth handler terminates before the global throttle middleware
app.all("/api/auth/*splat", throttle({ keyPrefix: "auth", points: 50, duration: 60, blockDuration: 10 }), (req, res) => {
  // Wrap the response to intercept successful auth operations
  authActivityMiddleware(req, res, () => {
    // After middleware sets up interceptors, call the auth handler
    toNodeHandler(auth)(req, res);
  });
});

// Google sends every user's change notifications from shared addresses; the IP throttle would drop them.
// The handler only accepts known channel tokens and does no work beyond queueing a sync.
app.post("/api/google-calendar/webhook", googleCalendarWebhook);
// Meta delivers from shared addresses too. The signature check needs the raw bytes, so this runs before express.json.
app.get("/api/whatsapp/webhook", whatsappWebhookVerify);
app.post("/api/whatsapp/webhook", express.raw({ type: "*/*", limit: "2mb" }), whatsappWebhook);

// Per visitor IP. A whole agency office can share one IP and a dashboard load makes many calls,
// so the general API allows more than sign-in (above), which stays strict against brute force.
app.use(throttle({ keyPrefix: "api", points: 300, duration: 60, blockDuration: 10 }));
// Reduced body size limit for security (50mb was too high and vulnerable to DoS)
app.use('/api/webhooks', express.raw({ type: '*/*' }));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

app.use("/api/observability", observabilityRoutes);
app.use("/api/superadmin", superAdminRoutes);
app.use("/api/blog", blogRoutes);
app.use("/api/user", userProfileRoutes);
app.use("/api/organizations", organizationRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/subscriptions", subscriptionRoutes);
app.use('/api/portal-invitations', portalInvitationRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/attention", attentionRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/capacity-scenarios", scenarioRoutes);
app.use("/api/capacity", capacityRoutes);
app.use("/api/workflows", workflowsRoutes);
app.use("/api/client-pending", clientPendingRoutes);
app.use("/api/leads", leadsRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api", calendarEventsRoutes);
app.use("/api/payment-links", paymentLinksRoutes);
app.use("/api/invoices", invoicesRoutes);
app.use("/api/revenue", revenueRoutes);
app.use("/api/support-tickets", universalSupportTicketRoutes);
app.use("/api/viewer", viewerRoutes);
app.use("/api/google-calendar", googleCalendarRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/ai", aiMonitoringRoutes);
app.use("/api/webhooks", webhookRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/newsletter", newsletterRoutes);
app.use("/api/custom-fields", customFieldsRoutes);
app.use("/api/whiteboards", whiteboardRoutes);
app.use("/api/dashboards", dashboardRoutes);
app.use("/api/project-planner", projectPlannerRoutes);
app.use("/api/proofs", proofRoutes);
app.use("/api/briefings", briefingRoutes);
app.use("/api/public/briefings", publicBriefingRoutes);
app.use("/api/docs", projectDocRoutes);
app.use("/api/client-reports", clientReportRoutes);
app.use("/api/public/client-reports", publicClientReportRoutes);
app.use("/api/task-automations", taskAutomationRoutes);
app.use("/api/integrations/monday", mondayRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/proposals", proposalsRoutes);
app.use("/api/onboarding", onboardingRoutes);
app.use("/api/crm", crmRoutes);
app.use("/api/automations", automationsRoutes);
app.use("/api", fileRoutes);
app.use(unknownRoutes);

// Global error handler middleware (must be last)
app.use(
  (
    err: Error,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    logger.error("Unhandled error:", {
      error: err.message,
      stack: err.stack,
      path: req.path,
      method: req.method,
      ip: req.ip,
      userAgent: req.get("user-agent"),
    });

    // Don't leak error details in production
    const isProduction = process.env.NODE_ENV === "production";
    const isRailway =
      process.env.RAILWAY_ENVIRONMENT === "production" ||
      !!process.env.RAILWAY_PROJECT_ID;

    res.status(500).json({
      success: false,
      message:
        isProduction || isRailway ? "Internal server error" : err.message,
      ...(isProduction || isRailway
        ? {}
        : { stack: err.stack, path: req.path }),
    });
  },
);

void runReleaseMigrations(connection).then(() => {
  httpServer.listen(port as number, () => {
    logger.info(`Server is running on port ${port}`);


  });

}).catch((error) => {
  logger.error("Required schema migration failed; server was not started", error);
  process.exit(1);
});
