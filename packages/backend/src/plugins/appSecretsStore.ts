import type { DatabaseService } from '@backstage/backend-plugin-api';
import { KEEP_DAYS } from './appSecretsModel';

/**
 * The record of who saw or set a value of a secret (the tab Secrets of an application): who, which value, when and
 * why, what they did (`action`) and how it ended (`result`); the attempts that were refused too. Rows are only ever
 * added; a value is given, set or removed only after its row is written. Never the value itself.
 *
 * The table is created at start if missing. Its shape changed once: the column `action` (what was done: shown, set,
 * removed), added at start to a table that has none; the rows from before it are all `shown`. `result` is `done`,
 * `refused` or `failed`; the rows from before say `shown` for done, and are read as such.
 */
type Knex = Awaited<ReturnType<DatabaseService['getClient']>>;

export const VIEWS_TABLE = 'secret_views';
export type ViewAction = 'shown' | 'set' | 'removed';
export type ViewResult = 'done' | 'refused' | 'failed';
/** key: the name of the value; '*' for a whole secret (removed) */
export type View = { at: string; user: string; namespace: string; secret: string; key: string; reason: string; action: ViewAction; result: ViewResult };

const ACTIONS: readonly string[] = ['shown', 'set', 'removed'];
const actionOf = (v: unknown): ViewAction => (ACTIONS.includes(String(v)) ? (v as ViewAction) : 'shown');
const resultOf = (v: unknown): ViewResult => (v === 'refused' || v === 'failed' ? v : 'done');

export async function ensureViewsTable(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable(VIEWS_TABLE)) {
    // the table of before the values could be set: every row of it was a value shown
    if (!(await knex.schema.hasColumn(VIEWS_TABLE, 'action'))) {
      try {
        await knex.schema.alterTable(VIEWS_TABLE, t => {
          t.string('action', 16).notNullable().defaultTo('shown');
        });
      } catch (e) {
        // another replica starting at the same time added it first
        if (!(await knex.schema.hasColumn(VIEWS_TABLE, 'action'))) throw e;
      }
    }
    return;
  }
  await knex.schema.createTable(VIEWS_TABLE, t => {
    t.increments('id').primary();
    t.timestamp('at', { useTz: true }).notNullable().index('secret_views_at_idx');
    t.string('user_ref', 255).notNullable();
    t.string('entity_ref', 255).notNullable();
    t.string('namespace', 253).notNullable().index('secret_views_namespace_idx');
    t.string('secret', 253).notNullable();
    t.string('key', 253).notNullable();
    t.string('reason', 255).notNullable();
    t.string('result', 16).notNullable();
    t.string('action', 16).notNullable().defaultTo('shown');
  });
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(v as string | number)).toISOString();

export class ViewStore {
  constructor(private readonly knex: Knex) {}

  async add(v: Omit<View, 'at'> & { entity: string }, now = new Date()): Promise<string> {
    await this.knex(VIEWS_TABLE).insert({ at: now, user_ref: v.user, entity_ref: v.entity, namespace: v.namespace, secret: v.secret, key: v.key, reason: v.reason, result: v.result, action: v.action });
    return now.toISOString();
  }

  /** the record of a namespace since a moment, the most recent first */
  async list(namespace: string, since: Date, limit = 200): Promise<View[]> {
    const rows = await this.knex(VIEWS_TABLE).where({ namespace }).where('at', '>=', since).orderBy('at', 'desc').orderBy('id', 'desc').limit(limit);
    return rows.map((r: Record<string, unknown>) => ({ at: iso(r.at), user: String(r.user_ref), namespace: String(r.namespace), secret: String(r.secret), key: String(r.key), reason: String(r.reason), action: actionOf(r.action), result: resultOf(r.result) }));
  }

  /** deletes the rows older than KEEP_DAYS; how many */
  async prune(now = new Date()): Promise<number> {
    return this.knex(VIEWS_TABLE).where('at', '<', new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000)).delete();
  }
}
