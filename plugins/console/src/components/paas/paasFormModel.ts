import type { Form, Size, Stage } from '../../paas';

/** The form while it is written: every field as its control holds it. */
export type Draft = Omit<Form, 'web' | 'plan' | 'reason'> & { web: boolean; service: string; port: string; plan: string; reason: string };
export const STEPS = ['app', 'where', 'network', 'blocks', 'data', 'review'] as const;
export type StepId = (typeof STEPS)[number];
/** the fields of each step, as the backend names them in its refusals */
const FIELDS: Record<StepId, string[]> = {
  app: ['name', 'title', 'description', 'system', 'owner', 'tier', 'dataClassification'],
  where: ['repository', 'path', 'format', 'stages', 'size'],
  network: ['web.service', 'web.port'],
  blocks: [],
  data: ['plan', 'reason'],
  review: [],
};
export const TIERS = ['bronze', 'silver', 'gold'];
export const CLASSIFICATIONS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];
export const FORMATS = ['helm', 'kustomize', 'yaml'];
export const PLANS = ['critical', 'standard', 'rebuild', 'none'];
/** Blocks of the platform: a managed namespace cannot have them yet, the form shows what is coming. */
export const BLOCKS = ['sso', 's3', 'datahub', 'gateway', 'processes', 'events', 'dashboards', 'dms'];

export const emptyDraft = (owner = ''): Draft => ({
  name: '', title: '', description: '', system: '', newSystem: false, owner, tier: 'silver', dataClassification: 'INTERNAL', repository: '', path: 'deploy', format: 'helm',
  stages: ['dev'], size: 'S', web: true, service: 'web', port: '8080', plan: '', reason: '',
});
export function draftOf(f: Form): Draft {
  const { web, reason, ...rest } = f;
  return { ...rest, web: Boolean(web), service: web?.service ?? 'web', port: web ? String(web.port) : '8080', reason: reason ?? '' };
}
export function formOfDraft(d: Draft): Form {
  const { web, service, port, reason, ...rest } = d;
  return { ...rest, ...(web ? { web: { service: service.trim(), port: Number(port) } } : {}), ...(d.plan === 'none' ? { reason: reason.trim() } : {}) };
}

/**
 * What is wrong in a step, as keys of the texts (paas.err.*). The backend has the last word, with the same rules: this
 * only spares the trip.
 */
export function problemsOf(step: StepId, d: Draft, hosts: string[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (step === 'app') {
    if (!/^[a-z][a-z0-9]{2,30}$/.test(d.name)) e.name = 'name';
    for (const k of ['title', 'description', 'owner'] as const) if (!d[k].trim()) e[k] = 'required';
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(d.system)) e.system = d.newSystem ? 'system' : 'choose';
  }
  if (step === 'where') {
    const host = /^https:\/\/([A-Za-z0-9.-]+(?::[0-9]+)?)\/[A-Za-z0-9._~/-]+$/.exec(d.repository.trim())?.[1];
    if (!host) e.repository = 'repository';
    else if (!hosts.some(h => h.toLowerCase() === host.toLowerCase())) e.repository = 'host';
    if (!/^[a-z0-9][A-Za-z0-9._/-]*$/.test(d.path.trim()) || d.path.includes('..')) e.path = 'path';
    if (!d.stages.length) e.stages = 'stages';
  }
  if (step === 'network' && d.web) {
    if (!/^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/.test(d.service.trim())) e['web.service'] = 'service';
    const port = Number(d.port);
    if (!/^\d{1,5}$/.test(d.port.trim()) || port < 1 || port > 65535) e['web.port'] = 'port';
  }
  if (step === 'data') {
    if (!d.plan) e.plan = 'choose';
    if (d.plan === 'none' && !d.reason.trim()) e.reason = 'reason';
  }
  return e;
}
/** The first step with a problem in it, of the ones the backend found. */
export const stepOf = (fields: Record<string, string>): number => STEPS.findIndex(s => FIELDS[s].some(f => f in fields));

export const toggleStage = (stages: Stage[], s: Stage): Stage[] => (['dev', 'pre', 'pro'] as Stage[]).filter(x => (x === s ? !stages.includes(x) : stages.includes(x)));
export const sizeText = (s: { cpu: number; memoryGi: number; diskGi: number }) => `${s.cpu} CPU · ${s.memoryGi} GiB · ${s.diskGi} GiB`;
export type { Size };
