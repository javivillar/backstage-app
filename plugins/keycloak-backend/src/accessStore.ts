import type { DatabaseService } from '@backstage/backend-plugin-api';
import type { HostRequest, HostRequestState } from '@internal/backstage-plugin-portal-access-common';

/**
 * The record of access administration: who added or removed whom in which Keycloak group, kept in the database of
 * this plugin (Postgres in the platform, so it is in its backups). Rows are only ever added.
 *
 * Where the people come from git a change is asked for, not made: its row has the id of the request and, as the host says it, its
 * state and the number of its pull request. What was refused is not a change.
 *
 * The table is created at start if missing (as the conversations of the assistants), and its three last columns are added to
 * one of before.
 */
type Knex = Awaited<ReturnType<DatabaseService['getClient']>>;

export const TABLE = 'access_changes';
/** the most recent ones shown for a product */
export const MAX_LISTED = 50;

/** `refused`: someone tried a change they may not make (shown in Control and evidence, not with the changes of a product). */
export type AccessChange = {
  at: string;
  actor: string;
  action: 'add' | 'remove' | 'refused';
  username: string;
  group: string;
  component: string;
  /** the id of the request to the host; absent when the portal changed Keycloak itself */
  request?: string;
  /** how the request goes; asked: the host has not read it yet */
  state?: 'asked' | HostRequestState;
  pull?: number;
};
/** the states of a request that did not become a change */
const NOT_DONE = ['refused', 'expired'];

export async function ensureTable(knex: Knex): Promise<void> {
  await ensureChanges(knex);
  if (await knex.schema.hasColumn(TABLE, 'request_id')) return;
  await knex.schema.alterTable(TABLE, t => {
    t.string('request_id', 36).index('access_changes_request_idx');
    t.string('request_state', 16);
    t.integer('pull');
  });
}

async function ensureChanges(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable(TABLE)) return;
  await knex.schema.createTable(TABLE, t => {
    t.increments('id').primary();
    t.timestamp('at', { useTz: true }).notNullable();
    t.string('actor', 255).notNullable();
    t.string('action', 8).notNullable();
    t.string('username', 255).notNullable();
    t.string('group_name', 255).notNullable();
    t.string('component', 255).notNullable();
    t.index(['component', 'at'], 'access_changes_component_idx');
    t.index(['username', 'at'], 'access_changes_username_idx');
  });
}

const iso = (v: unknown) => (v instanceof Date ? v : new Date(v as string | number)).toISOString();
const changeOf = (r: Record<string, string>): AccessChange => ({
  at: iso(r.at),
  actor: r.actor,
  action: r.action as AccessChange['action'],
  username: r.username,
  group: r.group_name,
  component: r.component,
  ...(r.request_id ? { request: r.request_id, state: r.request_state as AccessChange['state'] } : {}),
  ...(r.pull ? { pull: Number(r.pull) } : {}),
});

export class AccessStore {
  constructor(private readonly knex: Knex) {}

  async record(change: Omit<AccessChange, 'at' | 'state' | 'pull'>, now = new Date()): Promise<void> {
    await this.knex(TABLE).insert({
      at: now,
      actor: change.actor,
      action: change.action,
      username: change.username,
      group_name: change.group,
      component: change.component,
      request_id: change.request ?? null,
      request_state: change.request ? 'asked' : null,
    });
  }

  /** What the host says of the requests, in their rows. */
  async follow(requests: HostRequest[]): Promise<void> {
    const open = await this.knex(TABLE).whereIn('request_state', ['asked', 'waiting', 'person', 'merged']).select('request_id', 'request_state', 'pull');
    const said = new Map(requests.map(r => [r.id, r]));
    for (const row of open) {
      const now = said.get(row.request_id);
      if (now && (now.state !== row.request_state || (now.pull ?? null) !== row.pull)) {
        await this.knex(TABLE).where({ request_id: row.request_id }).update({ request_state: now.state, pull: now.pull ?? null });
      }
    }
  }

  /** the requests to the host that add this person, the most recent first */
  async asked(usernames: string[]): Promise<AccessChange[]> {
    if (!usernames.length) return [];
    const rows = await this.knex(TABLE).whereIn('username', usernames).where({ action: 'add' }).whereNotNull('request_id').orderBy('at', 'desc').orderBy('id', 'desc');
    return rows.map(changeOf);
  }

  /** the last changes of a product, the most recent first */
  async list(component: string, limit = MAX_LISTED): Promise<AccessChange[]> {
    const rows = await this.knex(TABLE).where({ component }).whereIn('action', ['add', 'remove']).orderBy('at', 'desc').orderBy('id', 'desc').limit(limit);
    return rows.map(changeOf);
  }

  /** the last changes and refused attempts of every product, the most recent first */
  async recent(limit = 500): Promise<AccessChange[]> {
    const done = this.knex(TABLE).where(q => q.whereNull('request_state').orWhereNotIn('request_state', NOT_DONE));
    return (await done.orderBy('at', 'desc').orderBy('id', 'desc').limit(limit)).map(changeOf);
  }

  /** who was added to each group since a moment, and is not known to have been removed after */
  async addedSince(since: Date): Promise<Record<string, string[]>> {
    const rows = await this.knex(TABLE).where('at', '>=', since).whereIn('action', ['add', 'remove']).where(q => q.whereNull('request_state').orWhereIn('request_state', ['merged', 'applied'])).orderBy('at', 'asc').orderBy('id', 'asc');
    const added: Record<string, Set<string>> = {};
    for (const r of rows.map(changeOf)) {
      const set = (added[r.group] ??= new Set());
      if (r.action === 'add') set.add(r.username);
      else set.delete(r.username);
    }
    return Object.fromEntries(Object.entries(added).map(([g, s]) => [g, [...s]]));
  }
}
