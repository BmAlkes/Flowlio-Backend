import { eq } from "drizzle-orm";
import { database } from "@/configs/connection.config";
import { supportTickets } from "../../schema/schema";

type TicketActor = { id: string; role?: string | null; organizationId?: string | null };
type TicketScope = { submittedby: string; assignedto: string; client: string; destination: string };

/**
 * Same visibility as the ticket list and ticket detail: the Flowlio super admin
 * sees every ticket; anyone else sees tickets they submitted, tickets assigned
 * to them, and internal tickets of their own organization (sub-admins also see
 * their organization's platform tickets, as they could already update those).
 */
export function canAccessTicket(user: TicketActor, ticket: TicketScope): boolean {
  if (user.role === "superadmin") return true;
  if (ticket.submittedby === user.id || ticket.assignedto === user.id) return true;
  if (!user.organizationId || ticket.client !== user.organizationId) return false;
  return ticket.destination === "internal" || user.role === "subadmin";
}

/** Loads the ticket only if the user may see it; null when missing or not theirs. */
export async function findAccessibleTicket(ticketId: string, user: TicketActor) {
  const ticket = await database.query.supportTickets.findFirst({
    where: eq(supportTickets.id, ticketId),
    columns: { id: true, submittedby: true, assignedto: true, client: true, destination: true },
  });
  return ticket && canAccessTicket(user, ticket) ? ticket : null;
}
