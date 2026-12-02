import { deliverPortalInvitation } from '../../modules/portal-invitations/service';
import { env } from '../../utils/env.util';
import { scheduleClientReminders,deliverClientReminder } from '../../modules/client-pending/reminders';
import { deliverWorkflow } from '../../modules/workflows/delivery';
import { processWorkflowOrganization } from "../../modules/workflows/service";
import { processTaskAutomations } from "../../modules/task-automations/service";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../../schema/schema";
import { automationService } from "../automation/automation.service";
import { RecurringInvoiceService } from "../recurringInvoice.service";
import { recordAutomationRun } from "../../utils/automationRun.util";
import { jobContext } from "./context";
import { retryWebhooks, followupReminders } from "./database-handlers";
import { enqueue, type Handler, type Schedule } from "./queue";
import { sendTransactionalEmail } from "../email/transactional.service";
import { sendPushToUser } from "../../utils/web-push.util";
import { calendarSync } from "../../modules/google-calendar";
import { handleWhatsAppMessage } from "../../modules/whatsapp";
import type { Inbound } from "../../modules/whatsapp/cloud-api";
import { autoRenewalService } from "../autoRenewal.service";
import { nextMonthReset } from "../../utils/aiTokenLimit.util";
const automations = [
    ["task-overdue", "handleOverdueTasks", 8], ["project-risk", "handleProjectRiskAlerts", 9],
    ["lead-followup", "handleLeadFollowUpOverdue", 10], ["weekly-summary", "handleWeeklySummary", 8, 1],
    ["invoice-overdue", "handleInvoiceOverdue", 11], ["payment-link-reminder", "handlePaymentLinkReminder", 12],
    ["webhook-issue", "handleWebhookIssue"], ["new-lead-not-contacted", "handleNewLeadNotContacted"],
    ["client-inactivity", "handleClientInactivity", 9, 0], ["support-ticket-unanswered", "handleSupportTicketUnanswered"],
    ["trial-and-usage", "handleTrialAndUsageLimits", 6],
] as const;
export const schedules: Schedule[] = [
    { kind: "workflow-events", minutes: 1 },
    { kind: "task-automations", minutes: 1 },
    {kind:"client-request-scan",minutes:60},
    ...automations.map(([kind, , hour, weekday]) => ({ kind, minutes: hour === undefined ? 360 : 60, weekday })),
    { kind: "project-end", minutes: 1440, hour: 8 }, { kind: "recurring-invoices", minutes: 1440, hour: 8 },
    { kind: "ai-reset", minutes: 1440, hour: 0 }, { kind: "webhook-retries", minutes: 1 }, { kind: "followup-reminders", minutes: 60 },
    { kind: "subscription-renewal", minutes: 1440, hour: 0 },
    { kind: "calendar-sync", minutes: 15 },
    { kind: "client-reports", minutes: 60 },
];
const transactional = (run: Handler["run"]): Handler => ({
    transactional: true, run: (job, client) => jobContext.run({ job, client, database: drizzle(client, { schema, casing: "snake_case" }) }, () => run(job, client))
});
export const handlers: Record<string, Handler> = {
    'portal-invitation': {transactional:false,retryable:false,run:async(job,client)=>{
        await deliverPortalInvitation(client,job.payload,env.FRONTEND_DOMAIN,async(email,name,title,message,url)=>{
            const result=await sendTransactionalEmail({to:email,toName:name,templateKey:'portal_invitation',data:{title,message,url}});
            return result.success&&!!result.messageId;
        });
    }},
    "workflow-events": transactional(async (job, client) => {
        if (job.payload.organizationId) { await processWorkflowOrganization(client, String(job.payload.organizationId)); return; }
        const organizations = await client.query("select distinct organization_id from workflow_rules where enabled=true");
        for (const row of organizations.rows) await enqueue(client, "workflow-events", job.id + ":" + row.organization_id, { organizationId: row.organization_id }, job.scheduled_at);
    }),
    "task-automations": transactional(async (_job, client) => { await processTaskAutomations(client); }),
    // E-mails from task automations; sent only while the person is still an active member.
    "task-automation-email": { transactional: false, retryable: false, run: async (job, client) => {
        const { organizationId, userId, title, message } = job.payload as { organizationId: string; userId: string; title: string; message: string };
        const recipient = (await client.query("select u.email, u.name from users u join user_organizations m on m.user_id=u.id where u.id=$1 and m.organization_id=$2 and m.status='active'", [userId, organizationId])).rows[0];
        if (!recipient?.email) return;
        const result = await sendTransactionalEmail({ to: recipient.email, toName: recipient.name, templateKey: "workflow", data: { title, message } });
        if (!result.success) throw new Error("Task automation e-mail unconfirmed");
    } },
    "workflow-delivery": { transactional: false, retryable: false, run: async (job,client) => {
        await deliverWorkflow(client,String(job.payload.executionId),async(channel,recipient,content)=>{
            if(channel==='email'){const result=await sendTransactionalEmail({to:recipient.email,toName:recipient.name,templateKey:'workflow',data:content});return result.success&&!!result.messageId;}
            return (await sendPushToUser(recipient.id,{title:content.title,body:content.message},true))===true;
        });
    } },
    "client-request-scan": transactional(async(job,client)=>{
        if(job.payload.organizationId){await scheduleClientReminders(client,String(job.payload.organizationId));return;}
        const rows=await client.query("select distinct organization_id from client_requests where state='open' and reminder_hours>0 and reminder_next_at<=now()");
        for(const row of rows.rows)await enqueue(client,'client-request-scan',job.id+':'+row.organization_id,{organizationId:row.organization_id},job.scheduled_at);
    }),
    "client-request-reminder":{transactional:false,retryable:false,run:async(job,client)=>{await deliverClientReminder(client,String(job.payload.reminderId),async(channel,recipient,content)=>{
        if(channel==='email'){const result=await sendTransactionalEmail({to:recipient.email,toName:recipient.name,templateKey:'workflow',data:content});return result.success&&!!result.messageId;}
        return (await sendPushToUser(recipient.id,{title:content.title,body:content.message,data:{url:content.url}},true))===true;
    });}},
    "project-end": transactional(async () => { await automationService.handleProjectEndReminders(); }),
    "recurring-invoices": transactional(async () => { await RecurringInvoiceService.processRecurringInvoices(); }),
    "webhook-retries": transactional(async (_job, client) => { await retryWebhooks(client); }),
    "followup-reminders": transactional(async (_job, client) => { await followupReminders(client); }),
    "ai-reset": transactional(async (_job, client) => {
        await client.query("UPDATE ai_token_limits SET tokens_used=0,reset_at=$1,updated_at=now() WHERE is_active=true AND period='monthly' AND reset_at<=now()", [nextMonthReset()]);
    }),
    // External providers cannot participate in our transaction. Interrupted deliveries require reconciliation.
    "email-delivery": {
        transactional: false, run: async (job, client) => {
            const result = await sendTransactionalEmail(job.payload as Parameters<typeof sendTransactionalEmail>[0]);
            if (job.payload.automationRunId)
                await client.query("UPDATE automation_runs SET emails_sent=emails_sent+$2,emails_failed=emails_failed+$3 WHERE id=$1", [job.payload.automationRunId, result.success ? 1 : 0, result.success ? 0 : 1]);
            if (!result.success)
                throw new Error("Email delivery unconfirmed");
        }
    },
    "push-delivery": {
        transactional: false, run: async (job) => {
            await sendPushToUser(String(job.payload.userId), { title: String(job.payload.title), body: String(job.payload.body) }, true);
        }
    },
    "calendar-sync": {
        transactional: false, run: async (job, client) => {
            if (job.payload.userId)
                await calendarSync.syncUser(String(job.payload.userId));
            // The periodic run only fans out: one short job per connected user.
            else if ((await client.query("SELECT enabled FROM job_schedules WHERE kind='calendar-sync'")).rows[0]?.enabled)
                for (const userId of await calendarSync.connectedUsers())
                    await enqueue(client, "calendar-sync", job.id + ":" + userId, { userId }, job.scheduled_at);
        }
    },
    // AI calls and WhatsApp replies cannot be undone, so a failed message is never retried.
    "whatsapp-message": { transactional: false, retryable: false, run: async (job) => { await handleWhatsAppMessage(job.payload as unknown as Inbound); } },
    "subscription-renewal": { transactional: false, run: async () => { await autoRenewalService.performAutoRenewal(true); } },
    // Weekly client e-mails: each run prepares the weeks that are due and sends drafts whose time came.
    // Not retried: e-mails and AI credits cannot be taken back; a run is only sent once anyway.
    "client-reports": { transactional: false, retryable: false, run: async (job) => {
        const { clientReports } = await import("../../modules/client-reports/controller");
        await clientReports.processDue(new Date(job.scheduled_at));
    } },
};
for (const [kind, method, defaultHour] of automations) {
    handlers[kind] = transactional(async (job, client) => {
        // Old weekly slots must not regenerate the current week's summary repeatedly after a long outage.
        if (kind === "weekly-summary" && Date.now() - new Date(job.scheduled_at).getTime() >= 7 * 24 * 60 * 60 * 1000)
            return;
        if (!job.payload.organizationId) {
            const organizations = await client.query("SELECT id FROM organizations ORDER BY id");
            for (const org of organizations.rows)
                await enqueue(client, kind, job.id + ":" + org.id, { organizationId: org.id }, job.scheduled_at);
            return;
        }
        const options = { organizationId: String(job.payload.organizationId), ...(defaultHour === undefined ? {} : { scheduleFilter: { currentHour: new Date(job.scheduled_at).getUTCHours(), defaultHour } }) };
        const result = await automationService[method](options);
        if (result.errors.length || result.emailsFailed)
            throw new Error("Automation batch incomplete: " + kind);
        await recordAutomationRun(kind, result, "cron", options.organizationId);
    });
    if (kind === "weekly-summary")
        handlers[kind].retryable = false; // AI calls can already have consumed credits.
}
