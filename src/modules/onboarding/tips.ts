import type { Pool } from "pg";
import { z } from "zod";
import { OnboardingError } from "./service";

/** Screen tips are named by the frontend ("automations", "portal-welcome"); the server only keeps which ones a person has seen. */
const KEY = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const MAX_SEEN = 100;
const input = z.object({ seen: KEY.optional(), disabled: z.boolean().optional(), reset: z.literal(true).optional() }).strict()
  .refine(value => value.seen !== undefined || value.disabled !== undefined || value.reset !== undefined);

export interface TipsState { seen: string[]; disabled: boolean }

export function createTips(pool: Pool) {
  async function get(userId: string): Promise<TipsState> {
    const row = (await pool.query("select seen, disabled from user_tips where user_id=$1", [userId])).rows[0];
    return { seen: Array.isArray(row?.seen) ? row.seen : [], disabled: row?.disabled ?? false };
  }

  async function update(userId: string, body: unknown): Promise<TipsState> {
    const parsed = input.safeParse(body);
    if (!parsed.success) throw new OnboardingError(400, "INVALID_TIP");
    const { seen, disabled, reset } = parsed.data;
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("insert into user_tips(user_id) values($1) on conflict do nothing", [userId]);
      const row = (await client.query("select seen, disabled from user_tips where user_id=$1 for update", [userId])).rows[0];
      let list: string[] = reset ? [] : (Array.isArray(row.seen) ? row.seen : []);
      if (seen && !list.includes(seen)) list = [...list, seen].slice(-MAX_SEEN);
      const off = reset ? false : disabled ?? row.disabled;
      await client.query("update user_tips set seen=$2::jsonb, disabled=$3, updated_at=now() where user_id=$1", [userId, JSON.stringify(list), off]);
      await client.query("commit");
      return { seen: list, disabled: off };
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  return { get, update };
}
