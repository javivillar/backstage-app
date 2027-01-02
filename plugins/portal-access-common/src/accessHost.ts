/**
 * Who is in each group of a cluster with a core server comes from git. The portal does not write it: it asks the
 * OpenNebula host (opennebula, configuration/access_server.py), which opens the pull request, and reads there what
 * happened. Used by the backends that put people in groups.
 */

/** The attribute the core server leaves in the realm when it takes the first group over. */
export const PEOPLE_MARK = 'refresquito.people';
/** The longest reason the host takes. */
export const MAX_HOST_REASON = 200;

export type SignInPolicy = Partial<Record<'max_failures' | 'lock_minutes' | 'idle_minutes' | 'session_hours' | 'password_length', number>>;

/** What each field may be: the same limits as serverconfig.py of the host. */
export const SIGN_IN_LIMITS: Record<keyof SignInPolicy, [number, number]> = {
  max_failures: [3, 10],
  lock_minutes: [5, 60],
  idle_minutes: [5, 60],
  session_hours: [1, 12],
  password_length: [12, 64],
};

/** The policy of a value, or undefined when it is not one. */
export function signInPolicyOf(value: unknown): SignInPolicy | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const fields = Object.entries(value);
  const good = fields.every(([k, v]) => {
    const limits = Object.hasOwn(SIGN_IN_LIMITS, k) ? SIGN_IN_LIMITS[k as keyof SignInPolicy] : undefined;
    return limits && Number.isInteger(v) && v >= limits[0] && v <= limits[1];
  });
  return good && fields.length ? (Object.fromEntries(fields) as SignInPolicy) : undefined;
}

export type HostAction = 'add' | 'remove' | 'sign-in' | 'first' | 'settle';
/** waiting: the host has not merged it; person: somebody merges it in GitHub; merged: the server has not applied it yet */
export type HostRequestState = 'waiting' | 'person' | 'merged' | 'applied' | 'refused' | 'expired';
export const OPEN_STATES: HostRequestState[] = ['waiting', 'person', 'merged'];

export type HostAsk = {
  action: HostAction;
  group?: string;
  username?: string;
  sign_in?: SignInPolicy;
  /** the username of who asks */
  asked_by: string;
  reason?: string;
  urgent?: boolean;
  /** the portal lets who asks make this change: an ordinary group is merged without waiting for anybody */
  product_admin: boolean;
};

export type HostRequest = HostAsk & {
  id: string;
  at: string;
  state: HostRequestState;
  detail?: string;
  /** the number of its pull request */
  pull?: number | null;
};

export type HostGroup = {
  name: string;
  state: 'ok' | 'waiting' | 'refused' | 'unmanaged' | 'missing' | 'failed';
  component?: string;
  kind?: string;
  members: string[];
  missing: string[];
  extra: string[];
  unknown: string[];
  hub?: number;
  digest?: string;
  detail?: string;
};

/** What the core server said last of its Keycloak. */
export type HostReport = {
  digest: string;
  result: 'ok' | 'waiting' | 'refused' | 'failed';
  detail?: string;
  /** it has its account in the realm */
  applies: boolean;
  taken_over?: boolean;
  held_until?: string;
  locked?: number;
  failed_sign_ins?: number;
  sign_in?: SignInPolicy;
  at?: string;
  groups: HostGroup[];
};

export type HostState = {
  requests: HostRequest[];
  report: HostReport | null;
  files: Record<string, { approval: 'product' | 'person'; list: 'full' | 'shared' }>;
  at: string;
};

/** Why the host did not take a request, with the HTTP status for who asked. */
export class AccessHostError extends Error {
  constructor(readonly status: 400 | 429 | 503, message: string) {
    super(message);
    this.name = 'AccessHostError';
  }
}

/** Whether the people of a realm come from git. `settings`: GET of the realm; without its attributes it cannot be told, and it counts. */
export const peopleInGit = (settings: { attributes?: Record<string, string> }, hasHost: boolean): boolean =>
  settings.attributes ? settings.attributes[PEOPLE_MARK] === 'git' : hasHost;

export class AccessHost {
  constructor(private readonly options: { url: string; key: string }) {}

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(`${this.options.url}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${this.options.key}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // the cause may name the address, and never helps who asks
      throw new AccessHostError(503, 'The host that makes the changes of people does not answer. Nothing was changed: try again later.');
    }
  }

  /** Sends a request and gives its id. */
  async ask(request: HostAsk): Promise<string> {
    const id = globalThis.crypto.randomUUID();
    const body = { ...request, id, reason: (request.reason ?? '').trim().slice(0, MAX_HOST_REASON), urgent: request.urgent ?? false };
    const send = () => this.call('/access/request', { method: 'POST', body: JSON.stringify(body) });
    // the same id twice is one request: an answer that was lost is asked for once more
    const res = await send().catch(send);
    if (res.status === 202) return id;
    if (res.status === 400) throw new AccessHostError(400, 'The host does not take this request: a name has characters it does not allow.');
    if (res.status === 429) throw new AccessHostError(429, 'There are too many requests waiting. Try again in some minutes.');
    if (res.status === 403) throw new AccessHostError(503, 'The host does not know the key of this portal: the platform team has to give it a new one.');
    throw new AccessHostError(503, 'The host that makes the changes of people cannot take requests now. Nothing was changed: try again later.');
  }

  /** The requests of this cluster and the last report of its core server. */
  async state(): Promise<HostState> {
    const res = await this.call('/access/state');
    if (res.status === 403) throw new AccessHostError(503, 'The host does not know the key of this portal: the platform team has to give it a new one.');
    if (!res.ok) throw new AccessHostError(503, 'The host has nothing to say of this cluster yet.');
    try {
      const doc = await res.json();
      return { at: String(doc.at), requests: doc.requests ?? [], report: doc.report ?? null, files: doc.files ?? {} };
    } catch {
      throw new AccessHostError(503, 'The answer of the host cannot be read.');
    }
  }
}

/** The host of `keycloakAdmin.access.requests`, when the cluster has one. */
export function accessHostOf(config: { getOptionalString(key: string): string | undefined }): AccessHost | undefined {
  const url = config.getOptionalString('keycloakAdmin.access.requests.url');
  const key = config.getOptionalString('keycloakAdmin.access.requests.key');
  return url && key ? new AccessHost({ url: url.replace(/\/+$/, ''), key }) : undefined;
}
