// Loaded before application imports: CI never reads production .env values.
const Module = require("node:module");
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === "dotenv") return { config: () => ({ parsed: {} }) };
  return load.call(this, name, ...args);
};
const values = {
  NODE_ENV: "test", DATABASE_NAME: "flowlio_ci_unused",
  CONNECTION_URL: "postgres://postgres:flowlio_local_test@127.0.0.1:55442/flowlio_ci_unused",
  FRONTEND_DOMAIN: "http://127.0.0.1:4000", BACKEND_DOMAIN: "http://127.0.0.1:3333",
  BETTER_AUTH_SECRET: "flowlio-test-only-secret-with-at-least-32-characters",
  COOKIE_SECRET: "flowlio-test-only-cookie", JWT_SECRET: "flowlio-test-only-jwt",
  CLOUDINARY_API_SECRET: "test", CLOUDINARY_CLOUD_NAME: "test", CLOUDINARY_API_KEY: "test",
  GOOGLE_CLIENT_SECRET: "test", GOOGLE_CLIENT_ID: "test", GOOGLE_REDIRECT_URI: "http://127.0.0.1:3333/callback",
  BREVO_API_KEY: "test", BREVO_SENDER: "test@example.test", PAYPAL_MODE: "sandbox",
  PAYPAL_CLIENT_ID: "test", PAYPAL_CLIENT_SECRET: "test", PAYPAL_WEBHOOK_ID: "test",
  OPEN_AI: "test", ENABLE_BACKGROUND_SYNC: "false",
};
Object.assign(process.env, values);
const databases = {
  AUTH_TEST_DATABASE_URL: [55442, "flowlio_auth_test"],
  PORTAL_INVITATION_TEST_DATABASE_URL: [55442, "flowlio_portal_invitation_test"],
  SIMPLER_WORKFLOWS_TEST_DATABASE_URL: [55442, "flowlio_simpler_workflows_test"],
  AGENT_TEST_DATABASE_URL: [55442, "flowlio_agent_test"],
  GOOGLE_CALENDAR_TEST_DATABASE_URL: [55442, "flowlio_google_calendar_test"],
  WHATSAPP_TEST_DATABASE_URL: [55442, "flowlio_whatsapp_test"],
  SCENARIO_TEST_DATABASE_URL: [55442, "flowlio_scenario_test"],
  CLIENT_PENDING_TEST_DATABASE_URL: [55442, "flowlio_client_pending_test"],
  RETAINER_TEST_DATABASE_URL: [55442, "flowlio_retainer_test"],
  SCOPE_TEST_DATABASE_URL: [55442, "flowlio_scope_test"],
  AUDIT_READ_TEST_DATABASE_URL: [55442, "flowlio_audit_read_test"],
  ATTENTION_TEST_DATABASE_URL: [55442, "flowlio_attention_test"],
  AUDIT_TEST_DATABASE_URL: [55442, "flowlio_audit_test"],
  ONBOARDING_TEST_DATABASE_URL: [55442, "flowlio_onboarding_test"],
  STARTUP_TEST_DATABASE_URL: [55442, "flowlio_startup_test"],
  WORKFLOWS_TEST_DATABASE_URL: [55442, "flowlio_workflows_test"],
  CAPACITY_TEST_DATABASE_URL: [55442, "flowlio_capacity_test"],
  DELIVERY_TEST_DATABASE_URL: [55442, "flowlio_delivery_test"],
  MILESTONE_TEST_DATABASE_URL: [55442, "flowlio_milestone_test"],
  PROFITABILITY_TEST_DATABASE_URL: [55442, "flowlio_profitability_test"],
  PROPOSAL_PROJECT_TEST_DATABASE_URL: [55442, "flowlio_proposal_project_test"],
  AI_TEST_DATABASE_URL: [55442, "flowlio_ai_test"],
  INVOICE_TEST_DATABASE_URL: [55442, "flowlio_invoice_test"],
  TIME_INVOICE_TEST_DATABASE_URL: [55442, "flowlio_time_invoice_test"],
  TIMER_TEST_DATABASE_URL: [55442, "flowlio_timer_test"],
  RELEASE_TEST_DATABASE_URL: [55439, "flowlio_migration_test"],
  JOBS_TEST_DATABASE_URL: [55440, "flowlio_jobs_test"],
  DATA_ACCESS_TEST_DATABASE_URL: [55442, "flowlio_data_access_test"],
  OBSERVABILITY_TEST_DATABASE_URL: [55442, "flowlio_observability_test"],
  ORGANIZATION_DATA_TEST_DATABASE_URL: [55442, "flowlio_organization_data_test"],
  TASK_AUTOMATION_TEST_DATABASE_URL: [55442, "flowlio_task_automation_test"],
  MONDAY_TEST_DATABASE_URL: [55442, "flowlio_monday_test"],
  CONVERSATIONS_TEST_DATABASE_URL: [55442, "flowlio_conversations_test"],
  DASHBOARDS_TEST_DATABASE_URL: [55442, "flowlio_dashboards_test"],
  PROJECT_PLANNER_TEST_DATABASE_URL: [55442, "flowlio_project_planner_test"],
  PROOFING_TEST_DATABASE_URL: [55442, "flowlio_proofing_test"],
  WHITEBOARD_TEST_DATABASE_URL: [55442, "flowlio_whiteboard_test"],
  BRIEFING_TEST_DATABASE_URL: [55442, "flowlio_briefing_test"],
  PROJECT_DOCS_TEST_DATABASE_URL: [55442, "flowlio_project_docs_test"],
  CLIENT_REPORTS_TEST_DATABASE_URL: [55442, "flowlio_client_reports_test"],
};
for (const [key, [port, database]] of Object.entries(databases)) {
  process.env[key] = `postgres://postgres:flowlio_local_test@127.0.0.1:${port}/${database}`;
}
module.exports = { databases };
