import type { Request } from "express";

export type AutomationOrg =
  | { allowed: true; organizationId: string | undefined }
  | { allowed: false };

/**
 * Which organization an automation request may act on. Super admins may name
 * any organization (or none, meaning all of them, for manual runs); everyone
 * else acts on their own organization and may not name another one.
 */
export function resolveAutomationOrg(req: Request, requested: unknown): AutomationOrg {
  const named = typeof requested === "string" && requested.trim() ? requested.trim() : undefined;
  if (req.user?.isSuperAdmin) return { allowed: true, organizationId: named };
  const own = req.user?.organizationId || undefined;
  if (named && named !== own) return { allowed: false };
  return { allowed: true, organizationId: own };
}
