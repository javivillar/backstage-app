import type { DatabaseService } from '@backstage/backend-plugin-api';
import { KEEP_DAYS } from './appSecretsModel';

/**
 * The record of who saw a value of a secret (the tab Secrets of an application): who, which value, when and why,
 * and the attempts that were refused. Rows are only ever added; a value is given only after its row is written.
 * Never the value itself.
 *
 * The table is created at start if missing; a change of its shape needs a migration.
 */
type Knex = Awaited<ReturnType<DatabaseService['getClient']>>;

export const VIEWS_TABLE = 'secret_views';
export type View = { at: string; user: string; namespace: string; secret: string; key: string; reason: string; result: 'shown' | 'refused' };

export async function ensureViewsTable(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable(VIEWS_TABLE)) return;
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
  });
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(v as string | number)).toISOString();

export class ViewStore {
  constructor(private readonly knex: Knex) {}

  async add(v: Omit<View, 'at'> & { entity: string }, now = new Date()): Promise<string> {
    await this.knex(VIEWS_TABLE).insert({ at: now, user_ref: v.user, entity_ref: v.entity, namespace: v.namespace, secret: v.secret, key: v.key, reason: v.reason, result: v.result });
    return now.toISOString();
  }

  /** the record of a namespace since a moment, the most recent first */
  async list(namespace: string, since: Date, limit = 200): Promise<View[]> {
    const rows = await this.knex(VIEWS_TABLE).where({ namespace }).where('at', '>=', since).orderBy('at', 'desc').orderBy('id', 'desc').limit(limit);
    return rows.map((r: Record<string, unknown>) => ({ at: iso(r.at), user: String(r.user_ref), namespace: String(r.namespace), secret: String(r.secret), key: String(r.key), reason: String(r.reason), result: r.result === 'refused' ? 'refused' : 'shown' }));
  }

  /** deletes the rows older than KEEP_DAYS; how many */
  async prune(now = new Date()): Promise<number> {
    return this.knex(VIEWS_TABLE).where('at', '<', new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000)).delete();
  }
}
