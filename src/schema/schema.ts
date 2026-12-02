import type { ClientStatus } from "../contracts/core-api";
import {
  text,
  pgTable,
  integer,
  bigint,
  bigserial,
  check,
  varchar,
  boolean,
  timestamp,
  decimal,
  json,
  jsonb,
  index,
  unique,
  uniqueIndex,
  primaryKey,
  customType,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import crypto from "crypto";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified")
      .$defaultFn(() => false)
      .notNull(),
    twoFactorEnabled: boolean("two_factor_enabled")
      .$defaultFn(() => false)
      .notNull(),
    image: text("image"),
    phone: text("phone"),
    address: text("address"),
    billingEmail: text("billing_email"),
    role: text("role").$defaultFn(() => "user"), // Required by Better Auth admin plugin
    status: text("status").$defaultFn(() => "pending"),
    banned: boolean("banned").notNull().default(false),
    banReason: text("ban_reason"),
    banExpires: timestamp("ban_expires"),
    isOrganizationOwner: boolean("is_organization_owner").$defaultFn(
      () => false,
    ),
    isOrganizationManager: boolean("is_organization_manager").$defaultFn(
      () => false,
    ),
    isSuperAdmin: boolean("is_super_admin")
      .$defaultFn(() => false)
      .notNull(),
    subadminId: text("subadmin_id"),
    selectedPlanId: text("selected_plan_id"),
    pendingOrganizationData: json("pending_organization_data").$type<{
      organizationName?: string;
      organizationWebsite?: string;
      organizationIndustry?: string;
      organizationSize?: string;
      planId?: string;
    }>(), // Store organization details before payment
    timezone: text("timezone")
      .$defaultFn(() => "UTC")
      .notNull(),
    notificationPreferences: json("notification_preferences")
      .$type<{
        paymentAlerts: boolean;
        invoiceReminders: boolean;
        projectActivityUpdates: boolean;
        proposalNotifications: boolean;
        emailNotifications: boolean;
        pushNotifications: boolean;
        smsNotifications: boolean;
        [key: string]: any;
      }>()
      .$defaultFn(() => ({
        paymentAlerts: true,
        invoiceReminders: true,
        projectActivityUpdates: true,
        proposalNotifications: true,
        emailNotifications: true,
        pushNotifications: true,
        smsNotifications: true,
      })),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
    position: text("position"),
    // LGPD: when and which version of the Terms/Privacy Policy the user accepted at signup.
    termsAcceptedAt: timestamp("terms_accepted_at"),
    termsVersion: text("terms_version"),
    // Set when the account was anonymized at the user's request (personal data removed).
    deletedAt: timestamp("deleted_at"),
  },
  (table) => ({
    emailIdx: index("users_email_idx").on(table.email),
    superAdminIdx: index("users_super_admin_idx").on(table.isSuperAdmin),
  }),
);

export const twoFactor = pgTable("two_factor", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  backupCodes: json("backup_codes").$type<string[]>(),
  verified: boolean("verified").notNull().default(true),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: timestamp("locked_until"),
  createdAt: timestamp("created_at")
    .$defaultFn(() => new Date())
    .notNull(),
});

export const twoFactorBackupCodes = pgTable("two_factor_backup_codes", {
  id: text("id").primaryKey(),
  twoFactorId: text("two_factor_id")
    .notNull()
    .references(() => twoFactor.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  used: boolean("used")
    .$defaultFn(() => false)
    .notNull(),
  createdAt: timestamp("created_at")
    .$defaultFn(() => new Date())
    .notNull(),
});

// ==================== SUBSCRIPTION PLANS ====================

export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(), // "Free", "Basic", "Pro", "Enterprise"
    slug: text("slug").notNull().unique(), // "free", "basic", "pro", "enterprise"
    description: text("description"),
    customPlanName: text("custom_plan_name"),
    price: decimal("price", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency")
      .$defaultFn(() => "USD")
      .notNull(),
    billingCycle: text("billing_cycle")
      .$defaultFn(() => "monthly")
      .notNull(),
    durationValue: integer("duration_value"),
    durationType: text("duration_type"),
    trialDays: integer("trial_days").$defaultFn(() => 7), // Number of trial days (default 7, 0 = no trial)
    features: json("features").$type<{
      // Numeric limits (null = unlimited)
      maxUsers?: number | null;
      maxProjects?: number | null;
      maxStorage?: number | null; // in GB
      maxTasks?: number | null;
      maxLeads?: number | null;
      maxClients?: number | null;
      maxWebhooks?: number | null;
      maxInvoices?: number | null;
      maxProposals?: number | null;
      aiTokenLimit?: number | null; // tokens per month
      // Boolean feature flags
      aiAssist?: boolean;
      prioritySupport?: boolean;
      calendarAccess?: boolean;
      taskManagement?: boolean;
      timeTracking?: boolean;
      analyticsAccess?: boolean;
      apiAccess?: boolean;
      paymentLinks?: boolean;
      proposalsAccess?: boolean;
      whitelabel?: boolean;
      customDomain?: boolean;
      customFeatures?: string[];
      [key: string]: any;
    }>(),
    paypalPlanId: text("paypal_plan_id"),
    paypalProductId: text("paypal_product_id"),
    isActive: boolean("is_active")
      .$defaultFn(() => true)
      .notNull(),
    sortOrder: integer("sort_order")
      .$defaultFn(() => 0)
      .notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    slugIdx: index("subscription_plans_slug_idx").on(table.slug),
    activeIdx: index("subscription_plans_active_idx").on(table.isActive),
  }),
);

// ==================== ORGANIZATIONS ====================

export const organizations = pgTable(
  "organizations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description"),
    logo: text("logo"),
    logoPublicId: text("logo_public_id"),
    website: text("website"),
    industry: text("industry"),
    size: text("size"), // "1-10", "11-50", "51-200", "200+"
    country: text("country"),
    status: text("status").$defaultFn(() => "active"),
    subscriptionPlanId: text("subscription_plan_id").references(
      () => subscriptionPlans.id,
    ),
    subscriptionStatus: text("subscription_status").$defaultFn(() => "active"),
    subscriptionStartDate: timestamp("subscription_start_date"),
    subscriptionEndDate: timestamp("subscription_end_date"),
    trialEndsAt: timestamp("trial_ends_at"),
    // Set by the worker while the subscription is cancelled/expired; cleared if it becomes active again.
    // Inactive for 90 days -> warned at 75 -> data deleted (Terms of Service / LGPD).
    inactiveSince: timestamp("inactive_since", { withTimezone: true }),
    deletionWarningSentAt: timestamp("deletion_warning_sent_at", { withTimezone: true }),
    maxUsers: integer("max_users").$defaultFn(() => 5),
    maxProjects: integer("max_projects").$defaultFn(() => 3),
    maxStorage: integer("max_storage").$defaultFn(() => 1), // in GB
    // Per-org limit overrides — take precedence over plan limits (null = follow plan)
    overrideMaxLeads: integer("override_max_leads"),
    overrideMaxClients: integer("override_max_clients"),
    overrideMaxWebhooks: integer("override_max_webhooks"),
    overrideMaxTasks: integer("override_max_tasks"),
    overrideMaxInvoices: integer("override_max_invoices"),
    overrideMaxProposals: integer("override_max_proposals"),
    overrideAiTokenLimit: integer("override_ai_token_limit"),
    settings: json("settings").$type<{
      timezone: string;
      dateFormat: string;
      currency?: string | null;
      language: string;
      notifications: {
        email: boolean;
        push: boolean;
        sms: boolean;
      };
      // Demo account related fields
      demo?: boolean;
      demoCreatedAt?: string;
      demoCreatedBy?: string | null;
      demoRole?: string;
      passwordChanged?: boolean;
      [key: string]: any;
    }>(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    slugIdx: index("organizations_slug_idx").on(table.slug),
    statusIdx: index("organizations_status_idx").on(table.status),
    subscriptionIdx: index("organizations_subscription_idx").on(
      table.subscriptionStatus,
    ),
  }),
);

export const userOrganizations = pgTable(
  "user_organizations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    role: text("role")
      .notNull()
      .$defaultFn(() => "member"),
    status: text("status")
      .notNull()
      .$defaultFn(() => "active"),
    permissions: json("permissions").$type<{
      canManageUsers: boolean;
      canManageProjects: boolean;
      canManageBilling: boolean;
      canViewAnalytics: boolean;
      canInviteUsers: boolean;
      [key: string]: boolean;
    }>(),
    invitedBy: text("invited_by").references(() => users.id),
    invitedAt: timestamp("invited_at"),
    joinedAt: timestamp("joined_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    userOrgIdx: index("user_organizations_user_org_idx").on(
      table.userId,
      table.organizationId,
    ),
    roleIdx: index("user_organizations_role_idx").on(table.role),
    statusIdx: index("user_organizations_status_idx").on(table.status),
  }),
);

// ==================== SUB ADMIN TABLE ====================

export const subadmin = pgTable("subadmin", {
  id: text("id").primaryKey(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull().unique(),
  contactNumber: text("contact_number"),
  permission: text("permission")
    .notNull()
    .$defaultFn(() => "Sub Admin"),
  password: text("password"),
  logo: text("logo"),
  logoPublicId: text("logo_public_id"),
  createdBy: text("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at")
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: timestamp("updated_at")
    .$defaultFn(() => new Date())
    .notNull(),
});

// ==================== PROJECTS ====================

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey().notNull(),
    name: text("name").notNull(),
    projectNumber: text("project_number").notNull(),
    clientId: text("client_id").references(() => clients.id, {
      onDelete: "cascade",
    }),
    description: text("description"),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedTo: text("assigned_to").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status").$defaultFn(() => "pending"),
    visibility: text("visibility")
      .$type<"public" | "private">()
      .default("private"),
    startDate: timestamp("start_date"),
    endDate: timestamp("end_date"),
    progress: integer("progress").$defaultFn(() => 0),
    address: text("address"),
    budget: decimal("budget", { precision: 10, scale: 2 }),
    currencyCode: text("currency_code"),
    contractfile: text("contractfile"),
    contractfilePublicId: text("contractfile_public_id"), // For Cloudinary
    projectFiles: json("project_files").$type<{
      projectPdf?: {
        url: string;
        publicId: string;
        name: string;
        type: string;
        size?: number;
      };
      totalSize?: number;
    }>(),
    tags: json("tags").$type<string[]>(),
    customFields: json("custom_fields").$type<Record<string, any>>(),
    settings: json("settings").$type<{
      allowGuestAccess: boolean;
      autoAssignTasks: boolean;
      requireApproval: boolean;
      [key: string]: any;
    }>(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
    position: integer("position").default(0).notNull(),
  },
  (table) => ({
    orgIdx: index("projects_organization_idx").on(table.organizationId),
    statusIdx: index("projects_status_idx").on(table.status),
    createdByIdx: index("projects_created_by_idx").on(table.createdBy),
    clientIdx: index("projects_client_idx").on(table.clientId),
    assignedToIdx: index("projects_assigned_to_idx").on(table.assignedTo),
    projectNumberIdx: index("projects_project_number_idx").on(
      table.projectNumber,
    ),
    // Composite index for getProjectById query optimization
    orgIdIdx: index("projects_org_id_idx").on(table.organizationId, table.id),
    positionIdx: index("projects_position_idx").on(table.position),
  }),
);

// ==================== PROJECT COMMENTS ====================

export const projectComments = pgTable(
  "project_comments",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID())
      .notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    parentId: text("parent_id"), // Self-reference for replies - will be handled in relations
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    projectIdx: index("project_comments_project_idx").on(table.projectId),
    userIdx: index("project_comments_user_idx").on(table.userId),
    parentIdx: index("project_comments_parent_idx").on(table.parentId),
    taskIdx: index("project_comments_task_idx").on(table.taskId),
    createdAtIdx: index("project_comments_created_at_idx").on(table.createdAt),
  }),
);

// ==================== TASKS ====================

export const tasks = pgTable(
  "tasks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    title: text("title").notNull(),
    description: text("description"),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assignedTo: text("assigned_to").references(() => users.id, {
      onDelete: "set null",
    }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status")
      .$type<
        "todo" | "in_progress" | "completed" | "updated" | "delay" | "changes"
      >()
      .$defaultFn(() => "todo"),
    visibility: text("visibility")
      .$type<"public" | "private">()
      .default("private"),
    endDate: timestamp("end_date"),
    startAfter: text("start_after"),
    finishBefore: text("finish_before"),
    startDate: timestamp("start_date"),
    estimatedHours: decimal("estimated_hours", { precision: 10, scale: 2 }),
    actualHours: decimal("actual_hours", { precision: 10, scale: 2 }),
    attachments: json("attachments").$type<
      {
        id: string;
        name: string;
        url: string;
        size: number;
        type: string;
      }[]
    >(),
    parentId: text("parent_id").references((): any => tasks.id, {
      onDelete: "cascade",
    }),
    // Values of the organization's task custom fields, keyed by field id.
    customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    overdueNotifiedAt: timestamp("overdue_notified_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    projectIdx: index("tasks_project_idx").on(table.projectId),
    assignedToIdx: index("tasks_assigned_to_idx").on(table.assignedTo),
    statusIdx: index("tasks_status_idx").on(table.status),
    dueDateIdx: index("tasks_end_date_idx").on(table.endDate),
    parentIdIdx: index("tasks_parent_id_idx").on(table.parentId),
  }),
);

// ==================== BILLING & PAYMENTS ====================

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    status: text("status").notNull(), // active, cancelled, past_due, unpaid
    currentPeriodStart: timestamp("current_period_start").notNull(),
    currentPeriodEnd: timestamp("current_period_end").notNull(),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").$defaultFn(() => false),
    cancelledAt: timestamp("cancelled_at"),
    trialStart: timestamp("trial_start"),
    trialEnd: timestamp("trial_end"),
    stripeSubscriptionId: text("stripe_subscription_id").unique(),
    stripeCustomerId: text("stripe_customer_id"),
    metadata: json("metadata"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("subscriptions_organization_idx").on(table.organizationId),
    statusIdx: index("subscriptions_status_idx").on(table.status),
    stripeIdx: index("subscriptions_stripe_idx").on(table.stripeSubscriptionId),
  }),
);

export const invoiceNumberCounters = pgTable("invoice_number_counters", {
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  series: text("series").notNull(),
  lastValue: bigint("last_value", { mode: "bigint" }).notNull().default(sql`0`),
}, (table) => ({ primaryKey: primaryKey({ name: "invoice_number_counters_pkey", columns: [table.organizationId, table.series] }),
  nonNegative: check("invoice_number_counters_last_value_check", sql`${table.lastValue} >= 0`),
}));

export const invoices = pgTable(
  "invoices",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    commercialSource: text("commercial_source").unique(),
    projectId: text("project_id").references(() => projects.id, {onDelete:"set null"}),
    invoiceNumber: text("invoice_number").notNull(),
    clientname: text("client_name").notNull(),
    currencyCode: text("currency_code"),
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    status: text("status")
      .$defaultFn(() => "draft")
      .notNull(), // draft, sent, paid, overdue, cancelled
    datepaid: timestamp("date_paid"),
    dueDate: timestamp("due_date"),
    description: text("description"),
    pdfUrl: text("pdf_url"), // URL to generated PDF file
    pdfFileName: text("pdf_file_name"), // Original PDF filename
    pdfFileSize: integer("pdf_file_size"), // PDF file size in bytes
    paymentUrl: text("payment_url"), // External payment link for this invoice
    overdueNotifiedAt: timestamp("overdue_notified_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("invoices_organization_idx").on(table.organizationId),
    clientIdx: index("invoices_client_idx").on(table.clientId),
    statusIdx: index("invoices_status_idx").on(table.status),
    invoiceNumberIdx: index("invoices_invoice_number_idx").on(
      table.invoiceNumber,
    ),
    createdByIdx: index("invoices_created_by_idx").on(table.createdBy),
    // Invoice numbers should be unique per organization
    uniqueInvoiceNumberPerOrg: unique("unique_invoice_number_per_org").on(
      table.invoiceNumber,
      table.organizationId,
    ),
  }),
);

// ==================== PLAN PAYMENT REQUESTS (on-demand PayPal flow) ====================

export const planPaymentRequests = pgTable(
  "plan_payment_requests",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    paypalOrderId: text("paypal_order_id").notNull().unique(),
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency")
      .$defaultFn(() => "USD")
      .notNull(),
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date").notNull(),
    description: text("description"),
    notes: text("notes"),
    invoiceNumber: text("invoice_number"),
    status: text("status")
      .$defaultFn(() => "pending")
      .notNull(), // pending | completed | failed | cancelled
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("plan_payment_requests_org_idx").on(table.orgId),
    statusIdx: index("plan_payment_requests_status_idx").on(table.status),
    orderIdx: index("plan_payment_requests_order_idx").on(table.paypalOrderId),
  }),
);

// ==================== REVENUE ENTRIES ====================

export const revenueEntries = pgTable(
  "revenue_entries",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // stored as ISO date string YYYY-MM-DD
    amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
    currency: text("currency").notNull(),
    category: text("category").notNull().$defaultFn(() => "service"),
    source: text("source").notNull().$defaultFn(() => "manual"),
    description: text("description"),
    clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    invoiceId: text("invoice_id").unique().references(() => invoices.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at").$defaultFn(() => new Date()).notNull(),
    updatedAt: timestamp("updated_at").$defaultFn(() => new Date()).notNull(),
  },
  (table) => ({
    orgIdx: index("revenue_entries_org_idx").on(table.organizationId, table.date),
    clientIdx: index("revenue_entries_client_idx").on(table.clientId),
    sourceIdx: index("revenue_entries_source_idx").on(table.source),
  }),
);

export const recurringInvoices = pgTable(
  "recurring_invoices",
  {
    currencyCode: text("currency_code"),
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    templateName: text("template_name").notNull(),
    clientname: text("client_name").notNull(),
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    description: text("description"),
    frequency: text("frequency")
      .$type<"daily" | "weekly" | "monthly" | "yearly">()
      .notNull(),
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"),
    lastRunDate: timestamp("last_run_date"),
    nextRunDate: timestamp("next_run_date").notNull(),
    status: text("status")
      .$defaultFn(() => "active")
      .notNull(), // active, paused, completed
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("recurring_invoices_organization_idx").on(
      table.organizationId,
    ),
    clientIdx: index("recurring_invoices_client_idx").on(table.clientId),
    statusIdx: index("recurring_invoices_status_idx").on(table.status),
    nextRunIdx: index("recurring_invoices_next_run_idx").on(table.nextRunDate),
  }),
);

// ==================== AUTH TABLES (Better Auth) ====================

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  impersonatedBy: text("impersonated_by"),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
});

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    // Add unique constraint for (userId, providerId) combination
    userProviderUnique: unique("user_provider_unique").on(
      table.userId,
      table.providerId,
    ),
  }),
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at").$defaultFn(() => new Date()),
});

// ==================== RATE LIMITING ====================

export const throttleinsight = pgTable("throttle_insight", {
  waitTime: integer("wait_time").notNull(),
  msBeforeNext: integer("ms_before_next").notNull(),
  endPoint: varchar("end_point", { length: 225 }),
  pointsAllotted: integer("allotted_points").notNull(),
  consumedPoints: integer("consumed_points").notNull(),
  remainingPoints: integer("remaining_points").notNull(),
  key: varchar("key", { length: 225 }).primaryKey().notNull(),
  isFirstInDuration: boolean("is_first_in_duration").notNull(),
});

// ==================== USER MANAGEMENT ====================
export const userManagement = pgTable(
  "user_management",
  {
    id: text("id").primaryKey(),
    firstname: text("firstname").notNull(),
    lastname: text("lastname").notNull(),
    email: text("email").notNull().unique(),
    companyname: text("companyname").notNull(),
    phonenumber: text("phonenumber").notNull(),
    userrole: text("userrole").notNull(),
    setpermission: text("setpermission").notNull(),
    password: text("password").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    status: text("status")
      .$defaultFn(() => "active")
      .notNull(), // active, inactive, suspended
    isActive: boolean("is_active")
      .$defaultFn(() => true)
      .notNull(),
    lastLoginAt: timestamp("last_login_at"),
    loginAttempts: integer("login_attempts").$defaultFn(() => 0),
    lockedUntil: timestamp("locked_until"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
    position: text("position"),
  },
  (table) => ({
    emailIdx: index("user_management_email_idx").on(table.email),
    orgIdx: index("user_management_organization_idx").on(table.organizationId),
    statusIdx: index("user_management_status_idx").on(table.status),
    roleIdx: index("user_management_role_idx").on(table.userrole),
  }),
);

// ==================== PROJECT EXPENSES ====================

export const projectExpenses = pgTable(
  "project_expenses",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    category: text("category").notNull(),
    description: text("description").notNull(),
    date: timestamp("date").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    projectIdx: index("project_expenses_project_idx").on(table.projectId),
    categoryIdx: index("project_expenses_category_idx").on(table.category),
    dateIdx: index("project_expenses_date_idx").on(table.date),
  }),
);

// ==================== FILES & VERSIONS ====================

export const files = pgTable(
  "files",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    taskId: text("task_id").references(() => tasks.id, {
      onDelete: "cascade",
    }),
    clientId: text("client_id").references(() => clients.id, {
      onDelete: "cascade",
    }),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("files_organization_idx").on(table.organizationId),
    projectIdx: index("files_project_idx").on(table.projectId),
    taskIdx: index("files_task_idx").on(table.taskId),
    clientIdx: index("files_client_idx").on(table.clientId),
  }),
);

export const fileVersions = pgTable(
  "file_versions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    type: text("type").notNull(),
    versionNumber: integer("version_number").notNull(),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    fileIdx: index("file_versions_file_idx").on(table.fileId),
    versionIdx: index("file_versions_version_idx").on(table.versionNumber),
  }),
);

// ==================== CLIENT MANAGEMENT ====================

export const clients = pgTable(
  "clients",
  {
    currencyCode: text("currency_code"),
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    image: text("image"),
    imagePublicId: text("image_public_id"), // For Cloudinary
    phone: text("phone"),
    cpfcnpj: text("cpf_cnpj_number"),
    businessIndustry: text("business_industry"),
    address: text("address"),
    socialMediaLinks: json("social_media_links").$type<
      Array<{
        type: string;
        url: string;
      }>
    >(),
    customFields: json("custom_fields").$type<Record<string, any>>(),
    status: text("status")
      .$type<ClientStatus | "New Lead" | "Contacted" | "Qualified" | "Proposal Sent" | "Contract Signed" | "Project In Progress" | "Completed" | "Inactive" | "Lost">()
      .$defaultFn(() => "New Lead"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
    position: integer("position").default(0).notNull(),
    leadValue: decimal("lead_value", { precision: 10, scale: 2 }),
    leadProbability: integer("lead_probability").default(0), // 0-100
    lastInteractionAt: timestamp("last_interaction_at"),
    leadTemperature: text("lead_temperature").$type<"Hot" | "Warm" | "Cold" | "Lost">(),
    followUpAt: timestamp("follow_up_at"),
    followUpNote: text("follow_up_note"),
    clientType: text("type")
      .$type<"lead" | "client">()
      .$defaultFn(() => "lead"),
    webhookId: text("webhook_id"),
    webhookName: text("webhook_name"),
    assignedTo: text("assigned_to").references(() => users.id),
    assignedAt: timestamp("assigned_at"),
    followupNotifiedAt: timestamp("followup_notified_at"),
    portalAccessEnabled: boolean("portal_access_enabled").notNull().default(true),
  },
  (table) => ({
    orgIdx: index("clients_organization_idx").on(table.organizationId),
    userIdx: index("clients_user_idx").on(table.userId),
    statusIdx: index("clients_status_idx").on(table.status),
    emailIdx: index("clients_email_idx").on(table.email),
    emailOrgIdx: index("clients_email_org_idx").on(
      table.email,
      table.organizationId,
    ),
    positionIdx: index("clients_position_idx").on(table.position),
    assignedToIdx: index("clients_assigned_to_idx").on(table.assignedTo, table.organizationId),
  }),
);

// ==================== TIME TRACKING ====================

export const timeEntries = pgTable(
  "time_entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    clientId: text("client_id").references(() => clients.id),
    description: text("description"),
    startTime: timestamp("start_time").notNull(),
    endTime: timestamp("end_time"),
    duration: integer("duration"), // in minutes
    billable: boolean("billable").$defaultFn(() => true),
    hourlyRate: decimal("hourly_rate", { precision: 10, scale: 2 }),
    status: text("status").$defaultFn(() => "active"), // active, paused, completed
    tags: json("tags").$type<string[]>(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    userIdx: index("time_entries_user_idx").on(table.userId),
    projectIdx: index("time_entries_project_idx").on(table.projectId),
    taskIdx: index("time_entries_task_idx").on(table.taskId),
    startTimeIdx: index("time_entries_start_time_idx").on(table.startTime),
  }),
);

export const invoiceTimeItems = pgTable("invoice_time_items", {
  currencyCode: text("currency_code"),
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
  timeEntryId: text("time_entry_id").notNull().unique().references(() => timeEntries.id, { onDelete: "restrict" }),
  userName: text("user_name").notNull(), projectName: text("project_name").notNull(),
  taskTitle: text("task_title"), description: text("description"),
  startedAt: timestamp("started_at").notNull(), minutes: integer("minutes").notNull(),
  hourlyRate: decimal("hourly_rate", { precision: 10, scale: 2 }).notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
}, table => ({
  invoiceIdx: index("invoice_time_items_invoice_idx").on(table.invoiceId),
  minutesCheck: check("invoice_time_items_minutes_check", sql`${table.minutes} > 0`),
  rateCheck: check("invoice_time_items_hourly_rate_check", sql`${table.hourlyRate} > 0`),
  amountCheck: check("invoice_time_items_amount_check", sql`${table.amount} >= 0`),
}));

export const timeInvoicingRequests = pgTable("time_invoicing_requests", {
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  requestKey: text("request_key").notNull(), actorId: text("actor_id").notNull(),
  requestHash: text("request_hash").notNull(),
  invoiceId: text("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => ({ primaryKey: primaryKey({ columns: [table.organizationId, table.requestKey] }) }));

// ==================== NOTIFICATIONS ====================

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organizations.id),
    type: text("type").notNull(), // task_assigned, project_updated, billing, system
    title: text("title").notNull(),
    message: text("message").notNull(),
    data: json("data"), // Additional data for the notification
    read: boolean("read").$defaultFn(() => false),
    readAt: timestamp("read_at"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    userIdx: index("notifications_user_idx").on(table.userId),
    readIdx: index("notifications_read_idx").on(table.read),
    typeIdx: index("notifications_type_idx").on(table.type),
  }),
);

// ==================== PUSH SUBSCRIPTIONS ====================

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    userIdx: index("push_subscriptions_user_idx").on(table.userId),
  }),
);

// ==================== CLIENT INTERACTIONS (CRM Timeline) ====================

export const clientInteractions = pgTable(
  "client_interactions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    type: text("type")
      .$type<"note" | "call" | "email" | "meeting" | "status_change" | "temperature_change">()
      .notNull(),
    content: text("content").notNull(),
    metadata: json("metadata"), // e.g. { fromStatus: "New Lead", toStatus: "Contacted" }
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    clientIdx: index("client_interactions_client_idx").on(table.clientId),
    typeIdx: index("client_interactions_type_idx").on(table.type),
    createdAtIdx: index("client_interactions_created_at_idx").on(
      table.createdAt,
    ),
  }),
);

// ==================== INTERACTION REPLIES ====================

export const interactionReplies = pgTable(
  "interaction_replies",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    interactionId: text("interaction_id")
      .notNull()
      .references(() => clientInteractions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    interactionIdx: index("interaction_replies_interaction_idx").on(table.interactionId),
  }),
);

// ==================== LEAD FIELD DEFINITIONS ====================

export const leadFieldDefinitions = pgTable(
  "lead_field_definitions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type")
      .$type<"text" | "number" | "select" | "multiselect" | "date" | "boolean" | "url">()
      .notNull(),
    options: json("options").$type<string[]>(),
    required: boolean("required").$defaultFn(() => false),
    position: integer("position").$defaultFn(() => 0),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("lead_field_definitions_org_idx").on(table.orgId),
  }),
);

// ==================== LEAD WEBHOOKS ====================

export const leadWebhooks = pgTable(
  "lead_webhooks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    source: text("source")
      .$type<"wordpress" | "facebook" | "generic">()
      .notNull(),
    token: text("token").notNull().unique(),
    active: boolean("active").$defaultFn(() => true),
    fieldMapping: json("field_mapping").$type<Record<string, string>>().$defaultFn(() => ({})),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("lead_webhooks_org_idx").on(table.orgId),
  }),
);

// ==================== LEAD WEBHOOK LOGS ====================

export const leadWebhookLogs = pgTable(
  "lead_webhook_logs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    webhookId: text("webhook_id")
      .notNull()
      .references(() => leadWebhooks.id, { onDelete: "cascade" }),
    status: text("status").$type<"success" | "error" | "merged" | "pending_retry" | "retried_success" | "permanently_failed">().notNull(),
    payload: json("payload").$type<Record<string, any>>(),
    leadId: text("lead_id"),
    error: text("error"),
    ip: text("ip"),
    retryCount: integer("retry_count").default(0),
    nextRetryAt: timestamp("next_retry_at"),
    maxRetries: integer("max_retries").default(3),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    webhookIdx: index("lead_webhook_logs_webhook_idx").on(table.webhookId),
    createdAtIdx: index("lead_webhook_logs_created_at_idx").on(table.createdAt),
    retryIdx: index("lead_webhook_logs_retry_idx").on(table.status, table.nextRetryAt),
  }),
);

// ==================== LEAD TAGS ====================

export const leadTags = pgTable(
  "lead_tags",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().$defaultFn(() => "#6B7280"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("lead_tags_org_idx").on(table.organizationId),
    uniqueNamePerOrg: unique("lead_tags_org_name_unique").on(table.organizationId, table.name),
  }),
);

export const leadTagAssignments = pgTable(
  "lead_tag_assignments",
  {
    leadId: text("lead_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => leadTags.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.leadId, table.tagId] }),
    tagIdx: index("lead_tag_assignments_tag_idx").on(table.tagId),
  }),
);

// ==================== LEAD ROUTING RULES ====================

export const leadRoutingRules = pgTable(
  "lead_routing_rules",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    priority: integer("priority").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    conditions: json("conditions").$type<{
      match: "all" | "any";
      rules: Array<{ field: string; operator: string; value: string }>;
    }>().notNull(),
    actions: json("actions").$type<{
      assignTo?: string | null;
      setTemperature?: string | null;
      setStatus?: string | null;
      addTags?: string[];
      notify?: string[];
    }>().notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("lead_routing_rules_org_idx").on(table.organizationId, table.priority),
  }),
);

// ==================== AUDIT LOGS ====================

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id),
    userId: text("user_id").references(() => users.id),
    action: text("action").notNull(), // create, update, delete, login, etc.
    resource: text("resource").notNull(), // user, project, task, etc.
    resourceId: text("resource_id"),
    oldValues: json("old_values"),
    newValues: json("new_values"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    metadata: json("metadata"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("audit_logs_organization_idx").on(table.organizationId),
    userIdx: index("audit_logs_user_idx").on(table.userId),
    actionIdx: index("audit_logs_action_idx").on(table.action),
    resourceIdx: index("audit_logs_resource_idx").on(table.resource),
    createdAtIdx: index("audit_logs_created_at_idx").on(table.createdAt),
  }),
);

// ==================== INVITATIONS ====================

export const invitations = pgTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role")
      .notNull()
      .$defaultFn(() => "member"),
    permissions: json("permissions").$type<{
      canManageUsers: boolean;
      canManageProjects: boolean;
      canManageBilling: boolean;
      canViewAnalytics: boolean;
      canInviteUsers: boolean;
      [key: string]: boolean;
    }>(),
    invitedBy: text("invited_by")
      .notNull()
      .references(() => users.id),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    acceptedAt: timestamp("accepted_at"),
    status: text("status").$defaultFn(() => "pending"), // pending, accepted, expired, cancelled
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("invitations_organization_idx").on(table.organizationId),
    emailIdx: index("invitations_email_idx").on(table.email),
    tokenIdx: index("invitations_token_idx").on(table.token),
    statusIdx: index("invitations_status_idx").on(table.status),
  }),
);

// ==================== CUSTOM FIELDS ====================

export const customFieldDefinitions = pgTable(
  "custom_field_definitions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    entityType: text("entity_type")
      .notNull()
      .$defaultFn(() => "project"),
    name: text("name").notNull(),
    type: text("type").notNull(),
    options: json("options").$type<{ label: string; color: string }[]>(),
    // Task fields can belong to one project (like a Monday board column); null means every project.
    projectId: text("project_id").references((): any => projects.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("custom_field_definitions_org_idx").on(table.organizationId),
    entityTypeIdx: index("custom_field_definitions_entity_type_idx").on(
      table.entityType,
    ),
  }),
);

// ==================== SUPPORT TICKETS ====================

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    ticketNumber: text("ticket_number").notNull().unique(),
    subject: text("subject").notNull(),
    description: text("description").notNull(),
    priority: text("priority", {
      enum: ["low", "medium", "high", "urgent"],
    }).notNull(),
    status: text("status", {
      enum: ["open", "in_progress", "resolved", "closed"],
    })
      .notNull()
      .default("open"),
    submittedby: text("submitted_by")
      .notNull()
      .references(() => users.id),
    submittedbyRole: text("submitted_by_role").notNull(),
    submittedbyName: text("submitted_by_name").notNull(),
    destination: text("destination", { enum: ["internal", "platform"] })
      .notNull()
      .default("platform"),
    client: text("client").notNull(),
    assignedto: text("assigned_to").notNull(),
    createdon: timestamp("created_on").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    ticketNumberIdx: index("ticket_number_idx").on(table.ticketNumber),
    statusIdx: index("status_idx").on(table.status),
    priorityIdx: index("priority_idx").on(table.priority),
    submittedByIdx: index("submitted_by_idx").on(table.submittedby),
  }),
);

// ==================== SUPPORT TICKET MESSAGES ====================

export const supportTicketMessages = pgTable(
  "support_ticket_messages",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    senderRole: text("sender_role").notNull(),
    senderName: text("sender_name").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    ticketIdIdx: index("support_ticket_messages_ticket_id_idx").on(
      table.ticketId,
    ),
    senderIdIdx: index("support_ticket_messages_sender_id_idx").on(
      table.senderId,
    ),
  }),
);
// ==================== PAYMENT LINKS ====================

export const paymentLinks = pgTable(
  "payment_links",
  {
    currencyCode: text("currency_code"),
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    description: text("description").notNull(),
    project: text("project").notNull(),
    submittedby: text("submitted_by").notNull(),
    clientname: text("client_name").notNull(),
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    externalPaymentUrl: text("external_payment_url"),
    status: text("status").$defaultFn(() => "unpaid"),
    reminderNotifiedAt: timestamp("reminder_notified_at"),
    paymentLink: text("payment_link").notNull().unique(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("payment_links_organization_idx").on(table.organizationId),
    clientIdx: index("payment_links_client_idx").on(table.clientId),
    projectIdx: index("payment_links_project_idx").on(table.projectId),
    createdByIdx: index("payment_links_created_by_idx").on(table.createdBy),
    paymentLinkIdx: index("payment_links_payment_link_idx").on(
      table.paymentLink,
    ),
  }),
);

// ==================== RECENT ACTIVITIES ====================
export const recentActivities = pgTable(
  "recent_activities",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id").references(() => organizations.id),
    userId: text("user_id").references(() => users.id),
    actorId: text("actor_id").references(() => users.id),
    type: text("type").notNull(),
    action: text("action").notNull(),
    resource: text("resource").notNull(),
    resourceId: text("resource_id"),
    message: text("message"),
    metadata: json("metadata"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("recent_activities_org_idx").on(table.organizationId),
    actorIdx: index("recent_activities_actor_idx").on(table.actorId),
    typeIdx: index("recent_activities_type_idx").on(table.type),
    resIdx: index("recent_activities_res_idx").on(table.resource),
  }),
);

export const userOnboarding = pgTable(
  "user_onboarding",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // "admin" | "manager" | "viewer"
    dismissed: boolean("dismissed").$defaultFn(() => false).notNull(),
    dismissedAt: timestamp("dismissed_at"),
    completedAt: timestamp("completed_at"),
    steps: json("steps")
      .$type<Record<string, { completedAt: string } | null>>()
      .notNull()
      .$defaultFn(() => ({})),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    userOnboardingUserIdx: index("user_onboarding_user_idx").on(table.userId),
    userOnboardingRoleIdx: index("user_onboarding_role_idx").on(table.role),
  }),
);

export const aiTokenLimits = pgTable(
  "ai_token_limits",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    feature: text("feature"),
    tokenLimit: integer("token_limit").notNull(),
    tokensUsed: integer("tokens_used")
      .$defaultFn(() => 0)
      .notNull(),
    period: text("period")
      .default("monthly")
      .notNull(),
    resetAt: timestamp("reset_at"),
    alertThresholdPercent: integer("alert_threshold_percent")
      .$defaultFn(() => 80)
      .notNull(),
    isActive: boolean("is_active")
      .$defaultFn(() => true)
      .notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    organizationIdx: index("ai_token_limits_organization_idx").on(
      table.organizationId,
    ),
    userIdx: index("ai_token_limits_user_idx").on(table.userId),
    uniqueOrgUserFeature: unique("ai_token_limits_org_user_feature_unique").on(
      table.organizationId,
      table.userId,
      table.feature,
    ),
  }),
);

export const aiUsageLogs = pgTable(
  "ai_usage_logs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    feature: text("feature").notNull(),
    provider: text("provider")
      .default("openai")
      .notNull(),
    model: text("model"),
    promptTokens: integer("prompt_tokens")
      .$defaultFn(() => 0)
      .notNull(),
    completionTokens: integer("completion_tokens")
      .$defaultFn(() => 0)
      .notNull(),
    totalTokens: integer("total_tokens")
      .$defaultFn(() => 0)
      .notNull(),
    status: text("status")
      .default("success")
      .notNull(),
    endpoint: text("endpoint"),
    durationMs: integer("duration_ms"),
    errorMessage: text("error_message"),
    metadata: json("metadata"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    organizationIdx: index("ai_usage_logs_organization_idx").on(
      table.organizationId,
    ),
    userIdx: index("ai_usage_logs_user_idx").on(table.userId),
    featureIdx: index("ai_usage_logs_feature_idx").on(table.feature),
    createdAtIdx: index("ai_usage_logs_created_at_idx").on(table.createdAt),
    statusIdx: index("ai_usage_logs_status_idx").on(table.status),
  }),
);

export const aiUsageAlerts = pgTable(
  "ai_usage_alerts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    alertType: text("alert_type").notNull(),
    thresholdPercent: integer("threshold_percent"),
    tokensUsed: integer("tokens_used")
      .$defaultFn(() => 0)
      .notNull(),
    tokenLimit: integer("token_limit")
      .$defaultFn(() => 0)
      .notNull(),
    notifiedTo: text("notified_to"),
    isRead: boolean("is_read")
      .$defaultFn(() => false)
      .notNull(),
    metadata: json("metadata"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    organizationIdx: index("ai_usage_alerts_organization_idx").on(
      table.organizationId,
    ),
    userIdx: index("ai_usage_alerts_user_idx").on(table.userId),
  }),
);

export const webhookSecrets = pgTable(
  "webhook_secrets",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    label: text("label"),
    isActive: boolean("is_active")
      .$defaultFn(() => true)
      .notNull(),
    lastUsedAt: timestamp("last_used_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    organizationIdx: index("webhook_secrets_organization_idx").on(
      table.organizationId,
    ),
  }),
);

// ==================== AUTOMATION RUNS ====================

export const automationRuns = pgTable(
  "automation_runs",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id").references(() => organizations.id, { onDelete: "cascade" }),
    automationKey: text("automation_key").notNull(),
    itemsFound: integer("items_found").$defaultFn(() => 0),
    emailsSent: integer("emails_sent").$defaultFn(() => 0),
    emailsFailed: integer("emails_failed").$defaultFn(() => 0),
    errors: json("errors").$type<string[]>().$defaultFn(() => []),
    triggeredBy: text("triggered_by").$type<"cron" | "manual">().notNull(),
    runAt: timestamp("run_at").$defaultFn(() => new Date()).notNull(),
  },
  (table) => ({
    orgKeyIdx: index("automation_runs_org_key_idx").on(table.organizationId, table.automationKey),
    runAtIdx: index("automation_runs_run_at_idx").on(table.runAt),
  }),
);

// ==================== AUTOMATION SETTINGS ====================

export const automationSettings = pgTable(
  "automation_settings",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    automationKey: text("automation_key").notNull(),
    enabled: boolean("enabled").$defaultFn(() => true).notNull(),
    scheduleHourUtc: integer("schedule_hour_utc"),
    lastScheduledRunAt: timestamp("last_scheduled_run_at"),
  },
  (table) => ({
    uniqueOrgKey: unique("automation_settings_org_key").on(table.organizationId, table.automationKey),
    orgIdx: index("automation_settings_org_idx").on(table.organizationId),
  }),
);

// ==================== RELATIONS ====================

export const usersRelations = relations(users, ({ many }) => ({
  userOrganizations: many(userOrganizations, {
    relationName: "userOrganizations_userId",
  }),
  createdProjects: many(projects, { relationName: "projectCreator" }),
  assignedTasks: many(tasks, { relationName: "taskAssignee" }),
  createdTasks: many(tasks, { relationName: "taskCreator" }),
  sessions: many(session),
  accounts: many(account),
  timeEntries: many(timeEntries),
  notifications: many(notifications),
  auditLogs: many(auditLogs),
  createdClients: many(clients, { relationName: "clientCreator" }),
  sentInvitations: many(invitations, { relationName: "invitationSender" }),
  createdSubAdmins: many(subadmin, { relationName: "subadminCreator" }),
  supportTickets: many(supportTickets, { relationName: "ticketSubmitter" }),
  invitedUserOrganizations: many(userOrganizations, {
    relationName: "userOrganizations_invitedBy",
  }),
  createdUserMembers: many(userManagement, {
    relationName: "userManagementCreator",
  }),
  projectComments: many(projectComments),
  calendarEvents: many(calendarEvents),
  createdPaymentLinks: many(paymentLinks),
  createdInvoices: many(invoices),
  createdRecurringInvoices: many(recurringInvoices),
  supportTicketMessages: many(supportTicketMessages),
  aiTokenLimits: many(aiTokenLimits),
  aiUsageLogs: many(aiUsageLogs),
  aiUsageAlerts: many(aiUsageAlerts),
  webhookSecrets: many(webhookSecrets),
}));

// ── Blog ─────────────────────────────────────────────────────────────────────

export const blogPosts = pgTable("blog_posts", {
  id:              text("id").primaryKey().$defaultFn(() => crypto.randomUUID().replace(/-/g, "")),
  slug:            text("slug").notNull().unique(),
  title:           text("title").notNull(),
  excerpt:         text("excerpt"),
  content:         text("content").notNull().default(""),
  coverImage:      text("cover_image"),
  authorId:        text("author_id").references(() => users.id, { onDelete: "set null" }),
  authorName:      text("author_name"),
  status:          text("status").$type<"draft" | "published" | "archived">().notNull().default("draft"),
  category:        text("category"),
  tags:            json("tags").$type<string[]>().default([]),
  // SEO / GEO / AEO
  metaTitle:       text("meta_title"),
  metaDescription: text("meta_description"),
  metaKeywords:    text("meta_keywords"),
  canonicalUrl:    text("canonical_url"),
  ogImage:         text("og_image"),
  schemaMarkup:    json("schema_markup"),   // JSON-LD structured data
  faq:             json("faq").$type<Array<{ question: string; answer: string }>>(),
  // Stats
  viewCount:       integer("view_count").notNull().default(0),
  readingTimeMin:  integer("reading_time_min"),
  featured:        boolean("featured").notNull().default(false),
  publishedAt:     timestamp("published_at"),
  createdAt:       timestamp("created_at").notNull().$defaultFn(() => new Date()),
  updatedAt:       timestamp("updated_at").notNull().$defaultFn(() => new Date()),
});

export const blogPostViews = pgTable("blog_post_views", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID().replace(/-/g, "")),
  postId:    text("post_id").notNull().references(() => blogPosts.id, { onDelete: "cascade" }),
  ipHash:    text("ip_hash"),
  referrer:  text("referrer"),
  userAgent: text("user_agent"),
  country:   text("country"),
  createdAt: timestamp("created_at").notNull().$defaultFn(() => new Date()),
});

export const blogPostsRelations = relations(blogPosts, ({ one }) => ({
  author: one(users, { fields: [blogPosts.authorId], references: [users.id] }),
}));

// ─────────────────────────────────────────────────────────────────────────────

export const organizationsRelations = relations(
  organizations,
  ({ one, many }) => ({
    subscriptionPlan: one(subscriptionPlans, {
      fields: [organizations.subscriptionPlanId],
      references: [subscriptionPlans.id],
    }),
    userOrganizations: many(userOrganizations),
    projects: many(projects),
    subscriptions: many(subscriptions),
    invoices: many(invoices),
    clients: many(clients),
    invitations: many(invitations),
    auditLogs: many(auditLogs),
    userManagement: many(userManagement),
    calendarEvents: many(calendarEvents),
    recurringInvoices: many(recurringInvoices),
  }),
);

export const subscriptionPlansRelations = relations(
  subscriptionPlans,
  ({ many }) => ({
    organizations: many(organizations),
    subscriptions: many(subscriptions),
  }),
);

export const invoicesRelations = relations(invoices, ({ one }) => ({
  organization: one(organizations, {
    fields: [invoices.organizationId],
    references: [organizations.id],
  }),
  client: one(clients, {
    fields: [invoices.clientId],
    references: [clients.id],
  }),
  creator: one(users, {
    fields: [invoices.createdBy],
    references: [users.id],
  }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [projects.organizationId],
    references: [organizations.id],
  }),
  creator: one(users, {
    fields: [projects.createdBy],
    references: [users.id],
    relationName: "projectCreator",
  }),
  tasks: many(tasks),
  timeEntries: many(timeEntries),
  comments: many(projectComments),
  expenses: many(projectExpenses),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  project: one(projects, {
    fields: [tasks.projectId],
    references: [projects.id],
  }),
  assignee: one(users, {
    fields: [tasks.assignedTo],
    references: [users.id],
    relationName: "taskAssignee",
  }),
  creator: one(users, {
    fields: [tasks.createdBy],
    references: [users.id],
    relationName: "taskCreator",
  }),
  parentTask: one(tasks, {
    fields: [tasks.parentId],
    references: [tasks.id],
    relationName: "subtasks",
  }),
  subtasks: many(tasks, {
    relationName: "subtasks",
  }),
  timeEntries: many(timeEntries),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  organization: one(organizations, {
    fields: [subscriptions.organizationId],
    references: [organizations.id],
  }),
  plan: one(subscriptionPlans, {
    fields: [subscriptions.planId],
    references: [subscriptionPlans.id],
  }),
}));

export const clientsRelations = relations(clients, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [clients.organizationId],
    references: [organizations.id],
  }),
  creator: one(users, {
    fields: [clients.createdBy],
    references: [users.id],
    relationName: "clientCreator",
  }),
  timeEntries: many(timeEntries),
  recurringInvoices: many(recurringInvoices),
}));

export const recurringInvoicesRelations = relations(
  recurringInvoices,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [recurringInvoices.organizationId],
      references: [organizations.id],
    }),
    client: one(clients, {
      fields: [recurringInvoices.clientId],
      references: [clients.id],
    }),
    creator: one(users, {
      fields: [recurringInvoices.createdBy],
      references: [users.id],
    }),
  }),
);

export const timeEntriesRelations = relations(timeEntries, ({ one }) => ({
  user: one(users, {
    fields: [timeEntries.userId],
    references: [users.id],
  }),
  project: one(projects, {
    fields: [timeEntries.projectId],
    references: [projects.id],
  }),
  task: one(tasks, {
    fields: [timeEntries.taskId],
    references: [tasks.id],
  }),
  client: one(clients, {
    fields: [timeEntries.clientId],
    references: [clients.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [notifications.organizationId],
    references: [organizations.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, {
    fields: [auditLogs.userId],
    references: [users.id],
  }),
  organization: one(organizations, {
    fields: [auditLogs.organizationId],
    references: [organizations.id],
  }),
}));

export const invitationsRelations = relations(invitations, ({ one }) => ({
  organization: one(organizations, {
    fields: [invitations.organizationId],
    references: [organizations.id],
  }),
  invitedBy: one(users, {
    fields: [invitations.invitedBy],
    references: [users.id],
    relationName: "invitationSender",
  }),
}));

export const supportTicketsRelations = relations(
  supportTickets,
  ({ one, many }) => ({
    submittedBy: one(users, {
      fields: [supportTickets.submittedby],
      references: [users.id],
      relationName: "ticketSubmitter",
    }),
    messages: many(supportTicketMessages),
  }),
);

export const supportTicketMessagesRelations = relations(
  supportTicketMessages,
  ({ one }) => ({
    ticket: one(supportTickets, {
      fields: [supportTicketMessages.ticketId],
      references: [supportTickets.id],
    }),
    sender: one(users, {
      fields: [supportTicketMessages.senderId],
      references: [users.id],
    }),
  }),
);

export const userOrganizationsRelations = relations(
  userOrganizations,
  ({ one }) => ({
    user: one(users, {
      fields: [userOrganizations.userId],
      references: [users.id],
      relationName: "userOrganizations_userId",
    }),
    organization: one(organizations, {
      fields: [userOrganizations.organizationId],
      references: [organizations.id],
    }),
    invitedBy: one(users, {
      fields: [userOrganizations.invitedBy],
      references: [users.id],
      relationName: "invitationSender",
    }),
  }),
);

export const subadminRelations = relations(subadmin, ({ one }) => ({
  createdBy: one(users, {
    fields: [subadmin.createdBy],
    references: [users.id],
    relationName: "subadminCreator",
  }),
}));

// ==================== CALENDAR EVENTS ====================

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    date: timestamp("date").notNull(),
    startHour: integer("start_hour").notNull(),
    endHour: integer("end_hour").notNull(),
    calendarType: text("calendar_type", {
      enum: ["work", "education", "personal", "meeting"],
    }).notNull(),
    platform: text("platform", {
      enum: ["google_meet", "whatsapp", "outlook", "none", "meeting"],
    }).$defaultFn(() => "none"),
    meetLink: text("meet_link"),
    whatsappNumber: text("whatsapp_number"),
    outlookEvent: text("outlook_event"),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Google Calendar integration fields
    googleEventId: text("google_event_id"), // Google Calendar event ID
    googleCalendarId: text("google_calendar_id"), // Google Calendar ID (usually 'primary')
    syncStatus: text("sync_status", {
      enum: ["synced", "pending", "failed", "not_synced"],
    }).$defaultFn(() => "not_synced"),
    lastSyncAt: timestamp("last_sync_at"),
    syncDirection: text("sync_direction", {
      enum: ["app_to_google", "google_to_app", "bidirectional"],
    }).$defaultFn(() => "bidirectional"),
    googleEventData: json("google_event_data").$type<{
      htmlLink?: string;
      hangoutLink?: string;
      conferenceData?: any;
      attendees?: any[];
      location?: string;
      recurrence?: string[];
      [key: string]: any;
    }>(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    organizationIdx: index("calendar_events_organization_idx").on(
      table.organizationId,
    ),
    userIdx: index("calendar_events_user_idx").on(table.userId),
    dateIdx: index("calendar_events_date_idx").on(table.date),
    calendarTypeIdx: index("calendar_events_calendar_type_idx").on(
      table.calendarType,
    ),
  }),
);

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(users, {
    fields: [session.userId],
    references: [users.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(users, {
    fields: [account.userId],
    references: [users.id],
  }),
}));

export const paymentLinksRelations = relations(paymentLinks, ({ one }) => ({
  organization: one(organizations, {
    fields: [paymentLinks.organizationId],
    references: [organizations.id],
  }),
  client: one(clients, {
    fields: [paymentLinks.clientId],
    references: [clients.id],
  }),
  project: one(projects, {
    fields: [paymentLinks.projectId],
    references: [projects.id],
  }),
  creator: one(users, {
    fields: [paymentLinks.createdBy],
    references: [users.id],
  }),
}));

export const userManagementRelations = relations(userManagement, ({ one }) => ({
  organization: one(organizations, {
    fields: [userManagement.organizationId],
    references: [organizations.id],
  }),
  createdBy: one(users, {
    fields: [userManagement.createdBy],
    references: [users.id],
    relationName: "userManagementCreator",
  }),
}));

export const projectCommentsRelations = relations(
  projectComments,
  ({ one, many }) => ({
    project: one(projects, {
      fields: [projectComments.projectId],
      references: [projects.id],
    }),
    user: one(users, {
      fields: [projectComments.userId],
      references: [users.id],
    }),
    parent: one(projectComments, {
      fields: [projectComments.parentId],
      references: [projectComments.id],
      relationName: "commentReplies",
    }),
    replies: many(projectComments, {
      relationName: "commentReplies",
    }),
  }),
);

export const projectExpensesRelations = relations(
  projectExpenses,
  ({ one }) => ({
    project: one(projects, {
      fields: [projectExpenses.projectId],
      references: [projects.id],
    }),
    creator: one(users, {
      fields: [projectExpenses.createdBy],
      references: [users.id],
    }),
  }),
);

// ==================== NEWSLETTER SUBSCRIBERS ====================

export const newsletterSubscribers = pgTable(
  "newsletter_subscribers",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    subscribed: boolean("subscribed")
      .$defaultFn(() => true)
      .notNull(),
    subscribedAt: timestamp("subscribed_at")
      .$defaultFn(() => new Date())
      .notNull(),
    unsubscribedAt: timestamp("unsubscribed_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    emailIdx: index("newsletter_subscribers_email_idx").on(table.email),
    subscribedIdx: index("newsletter_subscribers_subscribed_idx").on(
      table.subscribed,
    ),
  }),
);

export const calendarEventsRelations = relations(calendarEvents, ({ one }) => ({
  organization: one(organizations, {
    fields: [calendarEvents.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [calendarEvents.userId],
    references: [users.id],
  }),
}));

export const recentActivitiesRelations = relations(
  recentActivities,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [recentActivities.organizationId],
      references: [organizations.id],
    }),
    actor: one(users, {
      fields: [recentActivities.actorId],
      references: [users.id],
    }),
    user: one(users, {
      fields: [recentActivities.userId],
      references: [users.id],
    }),
  }),
);

export const filesRelations = relations(files, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [files.organizationId],
    references: [organizations.id],
  }),
  project: one(projects, {
    fields: [files.projectId],
    references: [projects.id],
  }),
  task: one(tasks, {
    fields: [files.taskId],
    references: [tasks.id],
  }),
  client: one(clients, {
    fields: [files.clientId],
    references: [clients.id],
  }),
  uploader: one(users, {
    fields: [files.uploadedBy],
    references: [users.id],
  }),
  versions: many(fileVersions),
}));

export const fileVersionsRelations = relations(fileVersions, ({ one }) => ({
  file: one(files, {
    fields: [fileVersions.fileId],
    references: [files.id],
  }),
  uploader: one(users, {
    fields: [fileVersions.uploadedBy],
    references: [users.id],
  }),
}));

// ==================== AI PROPOSALS ====================

export const proposals = pgTable(
  "proposals",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    projectTitle: text("project_title").notNull(),
    clientName: text("client_name").notNull(),
    companyName: text("company_name"),
    // Store the full AI-generated proposal data as JSON
    proposalData: json("proposal_data").$type<Record<string, any>>(),
    // Status: pending | approved | rejected
    status: text("status")
      .$defaultFn(() => "pending")
      .notNull(),
    approvedAt: timestamp("approved_at"),
    rejectedAt: timestamp("rejected_at"),
    rejectionReason: text("rejection_reason"),
    signedName: text("signed_name"),
    signatureImage: text("signature_image"),
    signedIp: text("signed_ip"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("proposals_organization_idx").on(table.organizationId),
    clientIdx: index("proposals_client_idx").on(table.clientId),
    statusIdx: index("proposals_status_idx").on(table.status),
    createdByIdx: index("proposals_created_by_idx").on(table.createdBy),
  }),
);

export const proposalsRelations = relations(proposals, ({ one }) => ({
  organization: one(organizations, {
    fields: [proposals.organizationId],
    references: [organizations.id],
  }),
  client: one(clients, {
    fields: [proposals.clientId],
    references: [clients.id],
  }),
  createdByUser: one(users, {
    fields: [proposals.createdBy],
    references: [users.id],
  }),
}));

// ==================== PROJECT MILESTONES ====================

export const projectMilestones = pgTable(
  "project_milestones",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: text("status")
      .$type<"pending" | "in_progress" | "completed">()
      .notNull()
      .$defaultFn(() => "pending"),
    position: integer("position").notNull().default(0),
    completedAt: timestamp("completed_at"),
    dueDate: timestamp("due_date"),
    createdAt: timestamp("created_at").notNull().$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at").notNull().$defaultFn(() => new Date()),
  },
  (table) => ({
    projectIdx: index("project_milestones_project_idx").on(table.projectId),
    orgIdx: index("project_milestones_org_idx").on(table.organizationId),
  })
);

export const projectMilestonesRelations = relations(projectMilestones, ({ one }) => ({
  project: one(projects, {
    fields: [projectMilestones.projectId],
    references: [projects.id],
  }),
  organization: one(organizations, {
    fields: [projectMilestones.organizationId],
    references: [organizations.id],
  }),
}));

// ==================== PROJECT & TASK TEMPLATES ====================

export const projectTemplates = pgTable(
  "project_templates",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name").notNull(),
    description: text("description"),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    isGlobal: boolean("is_global")
      .$defaultFn(() => false)
      .notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    orgIdx: index("project_templates_organization_idx").on(
      table.organizationId,
    ),
    globalIdx: index("project_templates_global_idx").on(table.isGlobal),
  }),
);

export const projectTemplateTasks = pgTable(
  "project_template_tasks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    templateId: text("template_id")
      .notNull()
      .references(() => projectTemplates.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    estimatedHours: decimal("estimated_hours", { precision: 10, scale: 2 }),
    order: integer("order")
      .$defaultFn(() => 0)
      .notNull(),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    templateIdx: index("project_template_tasks_template_idx").on(
      table.templateId,
    ),
  }),
);

export const projectTemplateRelations = relations(
  projectTemplates,
  ({ many, one }) => ({
    organization: one(organizations, {
      fields: [projectTemplates.organizationId],
      references: [organizations.id],
    }),
    creator: one(users, {
      fields: [projectTemplates.createdBy],
      references: [users.id],
    }),
    tasks: many(projectTemplateTasks),
  }),
);

export const projectTemplateTaskRelations = relations(
  projectTemplateTasks,
  ({ one }) => ({
    template: one(projectTemplates, {
      fields: [projectTemplateTasks.templateId],
      references: [projectTemplates.id],
    }),
  }),
);

export const clientInteractionsRelations = relations(
  clientInteractions,
  ({ one, many }) => ({
    client: one(clients, {
      fields: [clientInteractions.clientId],
      references: [clients.id],
    }),
    user: one(users, {
      fields: [clientInteractions.userId],
      references: [users.id],
    }),
    organization: one(organizations, {
      fields: [clientInteractions.organizationId],
      references: [organizations.id],
    }),
    replies: many(interactionReplies),
  }),
);

export const interactionRepliesRelations = relations(
  interactionReplies,
  ({ one }) => ({
    interaction: one(clientInteractions, {
      fields: [interactionReplies.interactionId],
      references: [clientInteractions.id],
    }),
    user: one(users, {
      fields: [interactionReplies.userId],
      references: [users.id],
    }),
  }),
);

// ==================== PROJECT RISK ALERTS ====================

export const projectRiskAlerts = pgTable(
  "project_risk_alerts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    riskScore: integer("risk_score").notNull(),
    delayRisk: integer("delay_risk").notNull(),
    budgetRisk: integer("budget_risk").notNull(),
    reasons: json("reasons").$type<string[]>().notNull(),
    overdueTaskTitles: json("overdue_task_titles").$type<string[]>(),
    status: text("status")
      .$type<"active" | "dismissed" | "resolved">()
      .$defaultFn(() => "active")
      .notNull(),
    dismissedAt: timestamp("dismissed_at"),
    dismissedBy: text("dismissed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    nextEligibleAt: timestamp("next_eligible_at"),
    createdAt: timestamp("created_at")
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: timestamp("updated_at")
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => ({
    projectIdx: index("project_risk_alerts_project_idx").on(table.projectId),
    orgIdx: index("project_risk_alerts_org_idx").on(table.organizationId),
    statusIdx: index("project_risk_alerts_status_idx").on(table.status),
  }),
);


export const durableJobs = pgTable("durable_jobs", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  payload: json("payload").notNull().default({}),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  lastError: text("last_error"),
}, table => ({ due: index("durable_jobs_due_idx").on(table.status,table.availableAt) }));
export const jobSchedules = pgTable("job_schedules", {
  kind: text("kind").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  intervalMinutes: integer("interval_minutes"),
  nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
});
// Per-user Google Calendar sync position (incremental sync token) and push-notification channel.
export const googleCalendarSyncState = pgTable("google_calendar_sync_state", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  syncToken: text("sync_token"),
  channelId: text("channel_id").unique(),
  channelResourceId: text("channel_resource_id"),
  channelToken: text("channel_token"),
  channelExpiresAt: timestamp("channel_expires_at", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// One WhatsApp number per user. The link is pending (code set) until a message with the code arrives from that number.
export const whatsappLinks = pgTable("whatsapp_links", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  phone: text("phone").unique(),
  language: text("language").notNull().default("pt"),
  codeHash: text("code_hash").unique(),
  codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  conversationId: text("conversation_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});


export const operationalEvents = pgTable("operational_events", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").references(() => organizations.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  code: text("code").notNull(),
  route: text("route").notNull(),
  correlationId: text("correlation_id").notNull(),
  release: text("release").notNull(),
  status: integer("status"),
  durationMs: integer("duration_ms"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [index("operational_events_org_time_idx").on(table.organizationId, table.occurredAt), index("operational_events_time_idx").on(table.occurredAt)]);

export const operationalMetrics = pgTable("operational_metrics", {
  scope: text("scope").notNull(),
  source: text("source").notNull(),
  bucketAt: timestamp("bucket_at", { withTimezone: true }).notNull(),
  requests: integer("requests").notNull(),
  errors: integer("errors").notNull(),
  durationMs: bigint("duration_ms", { mode: "number" }).notNull(),
  maxDurationMs: integer("max_duration_ms").notNull(),
}, table => [primaryKey({ columns: [table.scope, table.source, table.bucketAt] })]);

// Keep a conversion tombstone even when the source proposal or project is deleted.
export const proposalProjectConversions = pgTable("proposal_project_conversions", {
  sourceId: text("source_id").primaryKey(),
  proposalId: text("proposal_id").references(() => proposals.id, { onDelete: "set null" }),
  projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  sourceVersion: text("source_version").notNull(),
  sourceTitle: text("source_title").notNull(),
  templateId: text("template_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({ org: index("proposal_project_conversions_org_idx").on(table.organizationId) }));
export const projectFinancialSettings = pgTable("project_financial_settings", {
  projectId: text("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  currency: text("currency").notNull(),
  hourlyCost: decimal("hourly_cost", { precision: 10, scale: 2 }),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const deliveryReviews = pgTable("delivery_reviews", {
 completedVersion:text("completed_version"),
 completeMilestone:boolean("complete_milestone").notNull().default(false),
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  milestoneId: text("milestone_id").references(() => projectMilestones.id, { onDelete: "set null" }),
  clientId: text("client_id").references(() => clients.id, { onDelete: "set null" }),
  sourceVersion: text("source_version").notNull(),
  title: text("title").notNull(),
  dueDate: timestamp("due_date"),
  note: text("note").notNull(),
  state: text("state").notNull().default("pending"),
  requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
  requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  comment: text("comment"),
}, table => ({
  projectIdx: index("delivery_reviews_project_idx").on(table.projectId, table.requestedAt),
  sourceUnique: unique("delivery_reviews_source_unique").on(table.projectId, table.milestoneId, table.clientId, table.sourceVersion),
}));
export const memberCapacity = pgTable("member_capacity", {
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  weeklyMinutes: integer("weekly_minutes"),
  team: text("team").notNull().default(""),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => ({ key: primaryKey({ columns: [table.organizationId, table.userId] }), minutesCheck: check("member_capacity_minutes_check", sql`${table.weeklyMinutes} >= 0 AND ${table.weeklyMinutes} <= 10080`) }));
export const workflowRules = pgTable("workflow_rules", {
  actionType:text("action_type").notNull().default("notify"), recipientId:text("recipient_id"), channel:text("channel").notNull().default("internal"), targetProjectId:text("target_project_id"),
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  createdBy: text("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  trigger: text("trigger").notNull(),
  projectStatus: text("project_status"),
  title: text("title").notNull(),
  message: text("message").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  activatedAt: timestamp("activated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({ organizationIndex: index("workflow_rules_org_idx").on(table.organizationId), valid:check("workflow_action_valid",sql`${table.actionType} in ('notify','create_task','assign_project','prepare_billing') and ${table.channel} in ('internal','email','push')`) }));
export const workflowExecutions = pgTable("workflow_executions", {
  resourceType:text("resource_type"),resourceId:text("resource_id"),details:jsonb("details"),jobId:text("job_id"),attempts:integer("attempts").notNull().default(1),
  id: text("id").primaryKey(),
  ruleId: text("rule_id").notNull().references(() => workflowRules.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull(),
  outcome: text("outcome").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({ eventKey: uniqueIndex("workflow_execution_event_key").on(table.ruleId, table.eventId) }));
export const requestThrottle = pgTable("throttle", {
  key: varchar("key", { length: 255 }).primaryKey(),
  points: integer("points").notNull().default(0),
  expire: bigint("expire", { mode: "number" }),
});

export const onboardingProgress = pgTable("onboarding_progress", {
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  steps: json("steps").notNull().default({}),
  dismissed: boolean("dismissed").notNull().default(false),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => ({ scope: primaryKey({ columns: [table.organizationId, table.userId, table.role] }) }));

// Append-only business history. References intentionally survive resource/user deletion.
export const businessAuditEvents = pgTable("business_audit_events", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  actorKind: text("actor_kind").notNull(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: text("resource_id").notNull(),
  projectId: text("project_id"),
  operationId: text("operation_id").notNull(),
  changes: jsonb("changes").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  organizationTime: index("business_audit_org_time_idx").on(table.organizationId, table.occurredAt, table.id),
  resourceTime: index("business_audit_resource_time_idx").on(table.organizationId, table.resourceType, table.resourceId, table.occurredAt),
  operation: index("business_audit_operation_idx").on(table.organizationId, table.operationId),
}));

export const attentionPreferences = pgTable("attention_preferences", {
 organizationId:text("organization_id").primaryKey().references(()=>organizations.id,{onDelete:"cascade"}),
 approvalDays:integer("approval_days").notNull().default(7),proposalDays:integer("proposal_days").notNull().default(14),
 unbilledMinutes:integer("unbilled_minutes").notNull().default(60),budgetPercent:integer("budget_percent").notNull().default(80),
 updatedBy:text("updated_by").references(()=>users.id,{onDelete:"set null"}),updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
});
export const attentionTriage = pgTable("attention_triage", {
 organizationId:text("organization_id").notNull().references(()=>organizations.id,{onDelete:"cascade"}),
 sourceKey:text("source_key").notNull(),sourceRevision:text("source_revision").notNull(),
 assigneeId:text("assignee_id").references(()=>users.id,{onDelete:"set null"}),snoozedUntil:timestamp("snoozed_until",{withTimezone:true}),
 updatedBy:text("updated_by").references(()=>users.id,{onDelete:"set null"}),updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
},t=>({scope:primaryKey({columns:[t.organizationId,t.sourceKey]})}));

// Commercial change requests preserve the original project budget.
export const scopeChangeRequests = pgTable("scope_change_requests", {
 id:text("id").primaryKey(), organizationId:text("organization_id").notNull().references(()=>organizations.id,{onDelete:"cascade"}),
 projectId:text("project_id").notNull().references(()=>projects.id,{onDelete:"cascade"}), clientId:text("client_id").notNull(),
 requestedBy:text("requested_by").notNull(), title:text("title").notNull(), description:text("description").notNull(),
 attachments:jsonb("attachments").notNull().default([]), source:jsonb("source"), requestHash:text("request_hash").notNull(),
 state:text("state").notNull().default("requested"), revision:integer("revision").notNull().default(0),
 cancellationReason:text("cancellation_reason"), application:jsonb("application"),
 createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(), updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
},t=>({project:index("scope_changes_project_idx").on(t.organizationId,t.projectId,t.createdAt),state:check("scope_changes_state_check",sql`${t.state} in ('requested','analysis','awaiting','approved','rejected','applied','cancelled')`)}));
export const scopeChangeVersions = pgTable("scope_change_versions", {
 changeId:text("change_id").notNull().references(()=>scopeChangeRequests.id,{onDelete:"cascade"}), revision:integer("revision").notNull(),
 classification:text("classification").notNull(), estimatedHours:decimal("estimated_hours",{precision:10,scale:2}).notNull(),
 amount:decimal("amount",{precision:10,scale:2}).notNull(), currency:text("currency").notNull(),
 endDate:text("end_date"), baseEndDate:timestamp("base_end_date"), note:text("note").notNull(),
 createdBy:text("created_by").notNull(), createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
 decision:text("decision"), comment:text("comment"), decidedBy:text("decided_by"), decidedAt:timestamp("decided_at",{withTimezone:true}),
},t=>({key:primaryKey({columns:[t.changeId,t.revision]}),amount:check("scope_versions_amount_check",sql`${t.amount} >= 0 and ${t.estimatedHours} >= 0 and (${t.classification} = 'additional' or (${t.classification} = 'included' and ${t.amount} = 0))`)}));

// T29: monthly contracts, immutable period statements and exclusive time allocation.
export const retainers = pgTable("retainers", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull().references(() => organizations.id),
  clientId: text("client_id").notNull().references(() => clients.id), createdBy: text("created_by").notNull(),
  name: text("name").notNull(), currency: text("currency").notNull(), monthlyAmount: decimal("monthly_amount", { precision: 10, scale: 2 }).notNull(),
  includedMinutes: integer("included_minutes").notNull(), timezone: text("timezone").notNull(),
  startMonth: text("start_month").notNull(), endMonth: text("end_month"), renewal: text("renewal").notNull(),
  carryPolicy: text("carry_policy").notNull(), carryCap: integer("carry_cap").notNull(), carryMonths: integer("carry_months").notNull(),
  overagePolicy: text("overage_policy").notNull(), overageRate: decimal("overage_rate", { precision: 10, scale: 2 }).notNull(),
  recurringId: text("recurring_id").unique().references(() => recurringInvoices.id),
  state: text("state").notNull().default("active"), revision: integer("revision").notNull().default(0), requestHash: text("request_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ clientIdx: index("retainers_client_idx").on(t.organizationId, t.clientId),
  valid: check("retainers_valid", sql`${t.includedMinutes} >= 0 and ${t.monthlyAmount} >= 0 and ${t.carryCap} >= 0 and ${t.carryMonths} between 0 and 12 and ${t.overageRate} >= 0 and ${t.state} in ('active','paused','cancelled') and ${t.renewal} in ('manual','automatic') and ${t.carryPolicy} in ('expire','carry') and ${t.overagePolicy} in ('waive','approval')`) }));
export const retainerPeriods = pgTable("retainer_periods", {
  id: text("id").primaryKey(), retainerId: text("retainer_id").notNull().references(() => retainers.id),
  month: text("month").notNull(), startsAt: timestamp("starts_at", { withTimezone: true }).notNull(), endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  includedMinutes: integer("included_minutes").notNull(), carry: jsonb("carry").notNull().default(sql`'[]'::jsonb`),
  carryPending: boolean("carry_pending").notNull().default(false),
  state: text("state").notNull().default("open"), revision: integer("revision").notNull().default(0),
  statement: jsonb("statement"), decision: text("decision"), decidedBy: text("decided_by"), decidedAt: timestamp("decided_at", { withTimezone: true }), decisionNote: text("decision_note"),
  closedAt: timestamp("closed_at", { withTimezone: true }), closedBy: text("closed_by"),
}, t => ({ monthKey: unique("retainer_period_month_key").on(t.retainerId,t.month), valid: check("retainer_period_valid",sql`${t.endsAt}>${t.startsAt} and ${t.state} in ('open','closed') and ${t.includedMinutes}>=0`) }));
export const retainerEntries = pgTable("retainer_entries", {
  id: text("id").primaryKey(), periodId: text("period_id").notNull().references(() => retainerPeriods.id),
  timeEntryId: text("time_entry_id").unique().references(() => timeEntries.id, { onDelete: "restrict" }),
  sourceEntryId: text("source_entry_id"), minutes: integer("minutes").notNull(), kind: text("kind").notNull(),
  label: text("label").notNull(), startedAt: timestamp("started_at", { withTimezone: true }), createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
},t=>({ periodIdx:index("retainer_entries_period_idx").on(t.periodId,t.createdAt), valid:check("retainer_entry_valid",sql`${t.minutes}<>0 and ((${t.kind}='time' and ${t.minutes}>0 and ${t.timeEntryId} is not null and ${t.sourceEntryId} is null) or (${t.kind}='adjustment' and ${t.timeEntryId} is null and ${t.sourceEntryId} is not null))`) }));
export const retainerCommands = pgTable("retainer_commands", {
  id: text("id").primaryKey(), retainerId: text("retainer_id").notNull().references(() => retainers.id), actorId: text("actor_id").notNull(), fingerprint: text("fingerprint").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workflowEvents=pgTable("workflow_events",{id:text("id").primaryKey(),organizationId:text("organization_id").notNull().references(()=>organizations.id,{onDelete:"cascade"}),trigger:text("trigger").notNull(),projectId:text("project_id"),clientId:text("client_id"),sourceId:text("source_id").notNull(),revision:integer("revision"),occurredAt:timestamp("occurred_at",{withTimezone:true}).notNull().default(sql`clock_timestamp()`)},t=>({scan:index("workflow_events_scan").on(t.organizationId,t.trigger,t.occurredAt,t.id)}));
export const workflowBillingDrafts=pgTable("workflow_billing_drafts",{id:text("id").primaryKey(),organizationId:text("organization_id").notNull().references(()=>organizations.id,{onDelete:"cascade"}),sourceType:text("source_type").notNull(),sourceId:text("source_id").notNull(),revision:integer("revision").notNull(),amount:decimal("amount",{precision:10,scale:2}).notNull(),currency:text("currency").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow()},t=>({source:unique("workflow_billing_source_key").on(t.organizationId,t.sourceType,t.sourceId,t.revision),amount:check("workflow_billing_drafts_amount_check",sql`${t.amount}>0`)}));

export const clientRequests=pgTable("client_requests",{
 reviewRequired:boolean("review_required").notNull().default(true),
 id:text("id").primaryKey(),organizationId:text("organization_id").notNull().references(()=>organizations.id,{onDelete:"cascade"}),projectId:text("project_id").notNull().references(()=>projects.id,{onDelete:"cascade"}),clientId:text("client_id").notNull(),
 kind:text("kind").notNull(),title:text("title").notNull(),description:text("description").notNull(),questions:jsonb("questions").notNull().default([]),dependencies:text("dependencies").array().notNull().default(sql`'{}'::text[]`),
 assignedTo:text("assigned_to").references(()=>users.id,{onDelete:"set null"}),createdBy:text("created_by").notNull(),requestHash:text("request_hash").notNull(),dueDate:text("due_date"),timezone:text("timezone").notNull(),dueAt:timestamp("due_at",{withTimezone:true}),
 state:text("state").notNull().default("open"),revision:integer("revision").notNull().default(0),cycle:integer("cycle").notNull().default(1),reminderHours:integer("reminder_hours").notNull().default(0),reminderChannel:text("reminder_channel").notNull().default("internal"),reminderNextAt:timestamp("reminder_next_at",{withTimezone:true}),reminderCount:integer("reminder_count").notNull().default(0),reason:text("reason"),
 createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),completedAt:timestamp("completed_at",{withTimezone:true}),
},t=>({project:index("client_requests_project_idx").on(t.organizationId,t.projectId,t.createdAt,t.id),reminder:index("client_requests_reminder_idx").on(t.reminderNextAt).where(sql`${t.state}='open' and ${t.reminderHours}>0`),kind:check("client_requests_kind_check",sql`${t.kind} in ('briefing','question','file')`),state:check("client_requests_state_check",sql`${t.state} in ('open','answered','completed','cancelled')`),hours:check("client_requests_reminder_hours_check",sql`${t.reminderHours} in (0,24,48,72,168)`),channel:check("client_requests_reminder_channel_check",sql`${t.reminderChannel} in ('internal','email','push')`),count:check("client_requests_reminder_count_check",sql`${t.reminderCount} between 0 and 3`)}));
export const clientRequestResponses=pgTable("client_request_responses",{id:text("id").primaryKey(),requestId:text("request_id").notNull().references(()=>clientRequests.id,{onDelete:"cascade"}),cycle:integer("cycle").notNull(),actorId:text("actor_id").notNull(),message:text("message").notNull(),answers:jsonb("answers").notNull(),attachments:jsonb("attachments").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow()},t=>({cycle:unique("client_request_response_cycle_key").on(t.requestId,t.cycle)}));
export const clientRequestCommands=pgTable("client_request_commands",{id:text("id").primaryKey(),requestId:text("request_id").notNull().references(()=>clientRequests.id,{onDelete:"cascade"}),actorId:text("actor_id").notNull(),fingerprint:text("fingerprint").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow()});
export const clientRequestReminders=pgTable("client_request_reminders",{id:text("id").primaryKey(),requestId:text("request_id").notNull().references(()=>clientRequests.id,{onDelete:"cascade"}),cycle:integer("cycle").notNull(),sequence:integer("sequence").notNull(),jobId:text("job_id"),outcome:text("outcome").notNull().default("queued"),createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow()},t=>({sequence:unique("client_request_reminder_key").on(t.requestId,t.cycle,t.sequence)}));
export const clientRequestEvents=pgTable("client_request_events",{id:text("id").primaryKey(),requestId:text("request_id").notNull().references(()=>clientRequests.id,{onDelete:"cascade"}),action:text("action").notNull(),actorId:text("actor_id").notNull(),reason:text("reason").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow()},t=>({request:index("client_request_events_request_idx").on(t.requestId,t.createdAt,t.id)}));

export const capacityAbsences=pgTable('capacity_absences',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),startDate:text('start_date').notNull(),endDate:text('end_date').notNull(),kind:text('kind').notNull(),revision:integer('revision').notNull().default(0),createdBy:text('created_by').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({dates:check('capacity_absence_dates',sql`${t.startDate} <= ${t.endDate}`),kind:check('capacity_absences_kind_check',sql`${t.kind} in ('vacation','unavailable')`),lookup:index('capacity_absences_org_user_idx').on(t.organizationId,t.userId,t.startDate,t.endDate)}));
export const capacityScenarios=pgTable('capacity_scenarios',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),createdBy:text('created_by').notNull().references(()=>users.id,{onDelete:'cascade'}),title:text('title').notNull(),weekStart:text('week_start').notNull(),weeks:integer('weeks').notNull(),base:jsonb('base').notNull(),baseHash:text('base_hash').notNull(),changes:jsonb('changes').notNull().default(sql`'[]'::jsonb`),revision:integer('revision').notNull().default(0),state:text('state').notNull().default('draft'),creationHash:text('creation_hash').notNull(),applyKey:text('apply_key'),applyHash:text('apply_hash'),appliedIds:jsonb('applied_ids').notNull().default(sql`'[]'::jsonb`),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),appliedAt:timestamp('applied_at',{withTimezone:true})
},t=>({weeks:check('capacity_scenarios_weeks_check',sql`${t.weeks} between 1 and 12`),state:check('capacity_scenarios_state_check',sql`${t.state} in ('draft','applied')`),author:index('capacity_scenarios_author_idx').on(t.organizationId,t.createdBy,t.createdAt)}));

// Internal AI drafts and execution receipts. Client users never access these records.
export const aiAgentRuns=pgTable('ai_agent_runs',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),actorId:text('actor_id').notNull().references(()=>users.id,{onDelete:'cascade'}),actorScope:text('actor_scope').notNull(),inputHash:text('input_hash').notNull(),input:jsonb('input').notNull(),context:jsonb('context').notNull(),state:text('state').notNull().default('running'),result:jsonb('result'),errorCode:text('error_code'),applyHash:text('apply_hash'),conversationId:text('conversation_id'),receipts:jsonb('receipts').notNull().default(sql`'[]'::jsonb`),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({state:check('ai_agent_runs_state_check',sql`${t.state} in ('running','ready','applied','failed','cancelled')`),author:index('ai_agent_runs_author_idx').on(t.organizationId,t.actorId,t.createdAt),conversation:index('ai_agent_runs_conversation_idx').on(t.organizationId,t.actorId,t.conversationId,t.createdAt)}));

export const retainerProjectLinks=pgTable("retainer_project_links",{
 projectId:text("project_id").primaryKey().references(()=>projects.id,{onDelete:"cascade"}),
 retainerId:text("retainer_id").notNull().references(()=>retainers.id),
 createdBy:text("created_by").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
});

// LGPD data subject requests (export / deletion). Kept as proof that each request was answered.
export const privacyRequests=pgTable('privacy_requests',{
 id:text('id').primaryKey(),userId:text('user_id'),organizationId:text('organization_id'),type:text('type').$type<'export'|'deletion'>().notNull(),status:text('status').$type<'pending'|'completed'|'rejected'>().notNull(),details:jsonb('details'),requestedAt:timestamp('requested_at',{withTimezone:true}).notNull().defaultNow(),completedAt:timestamp('completed_at',{withTimezone:true})
},t=>({type:check('privacy_requests_type_check',sql`${t.type} in ('export','deletion')`),status:check('privacy_requests_status_check',sql`${t.status} in ('pending','completed','rejected')`),user:index('privacy_requests_user_idx').on(t.userId,t.requestedAt),pending:index('privacy_requests_status_idx').on(t.status,t.requestedAt)}));

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
// Per-organization snapshots (gzip JSON) used to restore one organization without touching the others.
export const organizationBackups=pgTable('organization_backups',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),kind:text('kind').$type<'scheduled'|'manual'|'pre_restore'>().notNull(),createdBy:text('created_by'),schemaVersion:integer('schema_version').notNull(),tableCount:integer('table_count').notNull(),rowCount:integer('row_count').notNull(),sizeBytes:integer('size_bytes').notNull(),data:bytea('data').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({kind:check('organization_backups_kind_check',sql`${t.kind} in ('scheduled','manual','pre_restore')`),org:index('organization_backups_org_idx').on(t.organizationId,t.createdAt)}));

// Follow-up emails to people who signed up but never finished (no plan or no payment), with their one-click answer.
export const signupFollowups=pgTable('signup_followups',{
 id:text('id').primaryKey(),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),stage:text('stage').$type<'no_plan'|'checkout'>().notNull(),sentBy:text('sent_by'),sentAt:timestamp('sent_at',{withTimezone:true}).notNull().defaultNow(),reason:text('reason'),answeredAt:timestamp('answered_at',{withTimezone:true}),optedOutAt:timestamp('opted_out_at',{withTimezone:true})
},t=>({stage:check('signup_followups_stage_check',sql`${t.stage} in ('no_plan','checkout')`),user:index('signup_followups_user_idx').on(t.userId,t.sentAt)}));

// Whiteboards (Excalidraw scenes). Standalone in the organization or tied to a project; images live in `files`, keyed by file id.
export const whiteboards=pgTable('whiteboards',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),projectId:text('project_id').references(()=>projects.id,{onDelete:'cascade'}),title:text('title').notNull(),elements:jsonb('elements').notNull().default(sql`'[]'::jsonb`),appState:jsonb('app_state').notNull().default(sql`'{}'::jsonb`),files:jsonb('files').notNull().default(sql`'{}'::jsonb`),revision:integer('revision').notNull().default(0),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),updatedBy:text('updated_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({org:index('whiteboards_org_idx').on(t.organizationId,t.updatedAt),project:index('whiteboards_project_idx').on(t.projectId)}));

// Task automations built by the organization: "When <trigger>, if <conditions>, then <actions>".
export const taskAutomationRules=pgTable('task_automation_rules',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),projectId:text('project_id').references(()=>projects.id,{onDelete:'cascade'}),name:text('name').notNull(),enabled:boolean('enabled').notNull().default(true),trigger:jsonb('trigger').notNull(),conditions:jsonb('conditions').notNull().default(sql`'[]'::jsonb`),actions:jsonb('actions').notNull().default(sql`'[]'::jsonb`),createdBy:text('created_by').notNull().references(()=>users.id,{onDelete:'cascade'}),runCount:integer('run_count').notNull().default(0),lastRunAt:timestamp('last_run_at',{withTimezone:true}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({org:index('task_automation_rules_org_idx').on(t.organizationId,t.enabled)}));
// Written by a database trigger on tasks, so changes from every screen, the AI, WhatsApp and imports are seen.
export const taskEvents=pgTable('task_events',{
 id:bigserial('id',{mode:'number'}).primaryKey(),organizationId:text('organization_id').notNull(),taskId:text('task_id').notNull(),projectId:text('project_id'),kind:text('kind').notNull(),changes:jsonb('changes').notNull().default(sql`'{}'::jsonb`),depth:integer('depth').notNull().default(0),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),processedAt:timestamp('processed_at',{withTimezone:true})
},t=>({pending:index('task_events_pending_idx').on(t.id).where(sql`${t.processedAt} is null`),kind:check('task_events_kind_check',sql`${t.kind} in ('created','updated','proof')`)}));
export const taskAutomationRuns=pgTable('task_automation_runs',{
 id:text('id').primaryKey(),ruleId:text('rule_id').notNull().references(()=>taskAutomationRules.id,{onDelete:'cascade'}),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),taskId:text('task_id'),runKey:text('run_key').notNull(),outcome:text('outcome').notNull(),details:jsonb('details'),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({once:uniqueIndex('task_automation_runs_once').on(t.ruleId,t.runKey),history:index('task_automation_runs_history_idx').on(t.organizationId,t.createdAt)}));

// Records brought in from another tool (Monday boards and items), so importing again updates instead of duplicating.
export const externalLinks=pgTable('external_links',{
 organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),source:text('source').notNull(),entityType:text('entity_type').notNull(),externalId:text('external_id').notNull(),entityId:text('entity_id').notNull(),importedAt:timestamp('imported_at',{withTimezone:true}).notNull().defaultNow()
},t=>({key:primaryKey({columns:[t.organizationId,t.source,t.entityType,t.externalId]}),entity:index('external_links_entity_idx').on(t.entityType,t.entityId),kinds:check('external_links_kind_check',sql`${t.source} in ('monday') and ${t.entityType} in ('project','task')`)}));

// Conversations: team channels, a conversation per project, task, client, and direct messages between members.
// Messages are INTERNAL (team only) or CLIENT (also shown in the client portal).
export const conversations=pgTable('conversations',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),kind:text('kind').$type<'channel'|'project'|'task'|'client'|'direct'>().notNull(),name:text('name'),projectId:text('project_id').references(()=>projects.id,{onDelete:'cascade'}),taskId:text('task_id').references(()=>tasks.id,{onDelete:'cascade'}),clientId:text('client_id').references(()=>clients.id,{onDelete:'cascade'}),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),archivedAt:timestamp('archived_at',{withTimezone:true}),lastMessageAt:timestamp('last_message_at',{withTimezone:true}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({kind:check('conversations_kind_check',sql`${t.kind} in ('channel','project','task','client','direct')`),org:index('conversations_org_idx').on(t.organizationId,t.kind),project:uniqueIndex('conversations_project_key').on(t.projectId).where(sql`${t.kind}='project'`),task:uniqueIndex('conversations_task_key').on(t.taskId).where(sql`${t.kind}='task'`),client:uniqueIndex('conversations_client_key').on(t.clientId).where(sql`${t.kind}='client'`),channel:uniqueIndex('conversations_channel_name_key').on(t.organizationId,t.name).where(sql`${t.kind}='channel'`)}));
export const conversationParticipants=pgTable('conversation_participants',{
 conversationId:text('conversation_id').notNull().references(()=>conversations.id,{onDelete:'cascade'}),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'})
},t=>({key:primaryKey({columns:[t.conversationId,t.userId]}),user:index('conversation_participants_user_idx').on(t.userId)}));
export const conversationReads=pgTable('conversation_reads',{
 conversationId:text('conversation_id').notNull().references(()=>conversations.id,{onDelete:'cascade'}),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),lastReadAt:timestamp('last_read_at',{withTimezone:true}).notNull().defaultNow()
},t=>({key:primaryKey({columns:[t.conversationId,t.userId]})}));
export const messages=pgTable('messages',{
 id:text('id').primaryKey(),conversationId:text('conversation_id').notNull().references(()=>conversations.id,{onDelete:'cascade'}),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),authorId:text('author_id').references(()=>users.id,{onDelete:'set null'}),authorKind:text('author_kind').$type<'member'|'client'|'system'>().notNull(),visibility:text('visibility').$type<'internal'|'client'>().notNull(),body:text('body').notNull(),parentId:text('parent_id'),mentions:jsonb('mentions').notNull().default(sql`'[]'::jsonb`),taskRefs:jsonb('task_refs').notNull().default(sql`'[]'::jsonb`),approval:jsonb('approval'),attachments:jsonb('attachments').notNull().default(sql`'[]'::jsonb`),source:text('source'),editedAt:timestamp('edited_at',{withTimezone:true}),deletedAt:timestamp('deleted_at',{withTimezone:true}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({timeline:index('messages_conversation_idx').on(t.conversationId,t.createdAt),parent:index('messages_parent_idx').on(t.parentId),checks:check('messages_kind_check',sql`${t.authorKind} in ('member','client','system') and ${t.visibility} in ('internal','client')`)}));
export const messageReactions=pgTable('message_reactions',{
 messageId:text('message_id').notNull().references(()=>messages.id,{onDelete:'cascade'}),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),emoji:text('emoji').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({key:primaryKey({columns:[t.messageId,t.userId,t.emoji]})}));

// Dashboards people build from widgets (source, measure, grouping, chart). Each viewer's own permissions decide what the widgets count.
export const dashboards=pgTable('dashboards',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),ownerId:text('owner_id').notNull().references(()=>users.id,{onDelete:'cascade'}),title:text('title').notNull(),shared:boolean('shared').notNull().default(false),widgets:jsonb('widgets').notNull().default(sql`'[]'::jsonb`),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({org:index('dashboards_org_idx').on(t.organizationId,t.updatedAt),owner:index('dashboards_owner_idx').on(t.ownerId)}));

// Visual approval (proofing): a file is sent for review, gets numbered pins with comments, new versions, and a decision.
export const proofReviews=pgTable('proof_reviews',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),projectId:text('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),taskId:text('task_id').references(()=>tasks.id,{onDelete:'cascade'}),title:text('title').notNull(),status:text('status').notNull().default('draft'),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),sentAt:timestamp('sent_at',{withTimezone:true}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({status:check('proof_reviews_status_check',sql`${t.status} in ('draft','sent','approved','changes')`),org:index('proof_reviews_org_idx').on(t.organizationId,t.updatedAt),project:index('proof_reviews_project_idx').on(t.projectId),task:index('proof_reviews_task_idx').on(t.taskId)}));
export const proofVersions=pgTable('proof_versions',{
 id:text('id').primaryKey(),reviewId:text('review_id').notNull().references(()=>proofReviews.id,{onDelete:'cascade'}),number:integer('number').notNull(),fileUrl:text('file_url').notNull(),fileName:text('file_name').notNull(),mimeType:text('mime_type').notNull(),pageCount:integer('page_count').notNull().default(1),uploadedBy:text('uploaded_by').references(()=>users.id,{onDelete:'set null'}),decision:text('decision'),decidedBy:text('decided_by').references(()=>users.id,{onDelete:'set null'}),decidedAt:timestamp('decided_at',{withTimezone:true}),decisionNote:text('decision_note'),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({number:uniqueIndex('proof_versions_number_idx').on(t.reviewId,t.number),decision:check('proof_versions_decision_check',sql`${t.decision} is null or ${t.decision} in ('approved','changes')`)}));
export const proofComments=pgTable('proof_comments',{
 id:text('id').primaryKey(),reviewId:text('review_id').notNull().references(()=>proofReviews.id,{onDelete:'cascade'}),versionId:text('version_id').notNull().references(()=>proofVersions.id,{onDelete:'cascade'}),parentId:text('parent_id'),number:integer('number'),x:decimal('x',{precision:7,scale:6}),y:decimal('y',{precision:7,scale:6}),page:integer('page').notNull().default(1),body:text('body').notNull(),authorId:text('author_id').references(()=>users.id,{onDelete:'set null'}),authorKind:text('author_kind').notNull(),visibility:text('visibility').notNull().default('client'),status:text('status').notNull().default('open'),resolvedBy:text('resolved_by').references(()=>users.id,{onDelete:'set null'}),resolvedAt:timestamp('resolved_at',{withTimezone:true}),taskId:text('task_id').references(()=>tasks.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({review:index('proof_comments_review_idx').on(t.reviewId,t.createdAt),parent:index('proof_comments_parent_idx').on(t.parentId),kind:check('proof_comments_author_kind_check',sql`${t.authorKind} in ('member','client')`),visibility:check('proof_comments_visibility_check',sql`${t.visibility} in ('internal','client')`),status:check('proof_comments_status_check',sql`${t.status} in ('open','resolved')`),pin:check('proof_comments_pin_check',sql`(${t.parentId} is null) = (${t.x} is not null and ${t.y} is not null and ${t.number} is not null)`)}));

// The organization's shared Excalidraw library (one per organization), replaced as a whole with a revision check.
export const whiteboardLibraries=pgTable('whiteboard_libraries',{
 organizationId:text('organization_id').primaryKey().references(()=>organizations.id,{onDelete:'cascade'}),items:jsonb('items').notNull().default(sql`'[]'::jsonb`),revision:integer('revision').notNull().default(0),updatedBy:text('updated_by').references(()=>users.id,{onDelete:'set null'}),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
});

// Public briefing forms: a link anyone can answer; each answer can become a lead and later a project.
export const briefingForms=pgTable('briefing_forms',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),title:text('title').notNull(),slug:text('slug').notNull(),intro:text('intro').notNull().default(''),steps:jsonb('steps').notNull().default(sql`'[]'::jsonb`),destination:text('destination').notNull().default('lead'),notifyUserIds:jsonb('notify_user_ids').notNull().default(sql`'[]'::jsonb`),status:text('status').notNull().default('draft'),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({slug:uniqueIndex('briefing_forms_slug_idx').on(t.organizationId,t.slug),destination:check('briefing_forms_destination_check',sql`${t.destination} in ('lead','project')`),status:check('briefing_forms_status_check',sql`${t.status} in ('draft','published')`)}));
export const briefingResponses=pgTable('briefing_responses',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),formId:text('form_id').notNull().references(()=>briefingForms.id,{onDelete:'cascade'}),contactName:text('contact_name').notNull(),contactEmail:text('contact_email').notNull(),contactPhone:text('contact_phone'),answers:jsonb('answers').notNull().default(sql`'[]'::jsonb`),files:jsonb('files').notNull().default(sql`'[]'::jsonb`),leadId:text('lead_id').references(()=>clients.id,{onDelete:'set null'}),projectId:text('project_id').references(()=>projects.id,{onDelete:'set null'}),status:text('status').notNull().default('new'),consentAt:timestamp('consent_at',{withTimezone:true}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({form:index('briefing_responses_form_idx').on(t.formId,t.createdAt),org:index('briefing_responses_org_idx').on(t.organizationId),status:check('briefing_responses_status_check',sql`${t.status} in ('new','lead','project','archived')`)}));

// Docs or wiki pages inside a project (TipTap JSON). Shared with the client only when visibility is 'client'.
export const projectDocs=pgTable('project_docs',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),projectId:text('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),parentId:text('parent_id').references(():any=>projectDocs.id,{onDelete:'cascade'}),title:text('title').notNull(),content:jsonb('content').notNull().default(sql`'{"type":"doc","content":[]}'::jsonb`),visibility:text('visibility').notNull().default('team'),position:integer('position').notNull().default(0),revision:integer('revision').notNull().default(0),source:text('source'),sourceId:text('source_id'),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),updatedBy:text('updated_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({project:index('project_docs_project_idx').on(t.projectId,t.position),source:uniqueIndex('project_docs_source_idx').on(t.projectId,t.sourceId),visibility:check('project_docs_visibility_check',sql`${t.visibility} in ('team','client')`)}));
export const projectDocVersions=pgTable('project_doc_versions',{
 id:text('id').primaryKey(),docId:text('doc_id').notNull().references(()=>projectDocs.id,{onDelete:'cascade'}),title:text('title').notNull(),content:jsonb('content').notNull(),revision:integer('revision').notNull(),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({doc:index('project_doc_versions_doc_idx').on(t.docId,t.createdAt)}));

// Weekly e-mail to the client about a project, and each prepared week (draft for review, then sent or skipped).
export const clientReports=pgTable('client_reports',{
 id:text('id').primaryKey(),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),projectId:text('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),enabled:boolean('enabled').notNull().default(false),weekday:integer('weekday').notNull().default(5),hour:integer('hour').notNull().default(17),timezone:text('timezone').notNull().default('America/Sao_Paulo'),language:text('language').notNull().default('pt'),recipients:jsonb('recipients').notNull().default(sql`'[]'::jsonb`),sections:jsonb('sections').notNull().default(sql`'{}'::jsonb`),review:boolean('review').notNull().default(false),reviewerId:text('reviewer_id').references(()=>users.id,{onDelete:'set null'}),createdBy:text('created_by').references(()=>users.id,{onDelete:'set null'}),lastSentAt:timestamp('last_sent_at',{withTimezone:true}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
},t=>({project:uniqueIndex('client_reports_project_idx').on(t.projectId),org:index('client_reports_org_idx').on(t.organizationId),weekday:check('client_reports_weekday_check',sql`${t.weekday} between 0 and 6`),hour:check('client_reports_hour_check',sql`${t.hour} between 0 and 23`)}));
export const clientReportRuns=pgTable('client_report_runs',{
 id:text('id').primaryKey(),reportId:text('report_id').notNull().references(()=>clientReports.id,{onDelete:'cascade'}),organizationId:text('organization_id').notNull().references(()=>organizations.id,{onDelete:'cascade'}),projectId:text('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),weekKey:text('week_key').notNull(),status:text('status').notNull().default('draft'),data:jsonb('data').notNull(),summary:text('summary'),sendAt:timestamp('send_at',{withTimezone:true}).notNull(),sentAt:timestamp('sent_at',{withTimezone:true}),reviewedBy:text('reviewed_by').references(()=>users.id,{onDelete:'set null'}),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow()
},t=>({week:uniqueIndex('client_report_runs_week_idx').on(t.reportId,t.weekKey),due:index('client_report_runs_due_idx').on(t.status,t.sendAt),status:check('client_report_runs_status_check',sql`${t.status} in ('draft','sending','sent','skipped','failed')`)}));
// Which first-visit screen tips a person has seen, and whether they turned tips off. Per person, so it follows them across devices.
export const userTips=pgTable('user_tips',{
 userId:text('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),seen:jsonb('seen').$type<string[]>().notNull().default(sql`'[]'::jsonb`),disabled:boolean('disabled').notNull().default(false),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow()
});
