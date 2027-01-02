/**
 * The file of a managed namespace (Portal › Platform as a Service): what the form sends, the file
 * bootstrap/app-of-apps/apps/<name>.yaml of the services repository, and the text of its pull request.
 *
 * The rules are the ones of the template that reads the file (rq.managedChecks and rq.pythonApps in
 * bootstrap/app-of-apps/templates/_pythonapps.tpl): what is accepted here must render there. The template refuses the
 * keys platform, secrets, exceptions and state for now, so nothing here writes them.
 */
import { isMap, parseDocument, Scalar, stringify } from 'yaml';

export const STAGES = ['dev', 'pre', 'pro'] as const;
export type Stage = (typeof STAGES)[number];
/** The limits of each stage: the sum of what its containers may use (charts/managed-namespace-oneke values.yaml, sizes). */
export const SIZES = {
  S: { cpu: 2, memoryGi: 4, diskGi: 20 },
  M: { cpu: 4, memoryGi: 8, diskGi: 50 },
  L: { cpu: 8, memoryGi: 16, diskGi: 100 },
} as const;
export type Size = keyof typeof SIZES;
export const FORMATS = ['helm', 'kustomize', 'yaml'] as const;
export type Format = (typeof FORMATS)[number];
export const PLANS = ['critical', 'standard', 'rebuild', 'none'] as const;
export type Plan = (typeof PLANS)[number];
export const TIERS = ['bronze', 'silver', 'gold'] as const;
export type Tier = (typeof TIERS)[number];

export type Form = {
  name: string;
  title: string;
  description: string;
  /** its business service: a System of the catalogue, or a new one this file makes (newSystem) */
  system: string;
  newSystem: boolean;
  /** a Group of the catalogue */
  owner: string;
  tier: Tier;
  dataClassification: string;
  repository: string;
  path: string;
  format: Format;
  stages: Stage[];
  size: Size;
  web?: { service: string; port: number };
  plan: Plan;
  reason?: string;
};

/** What is wrong with the form, by field. */
export class FormError extends Error {
  constructor(readonly fields: Record<string, string>, message = Object.values(fields).join(' ')) {
    super(message);
  }
}

/** A file that is not one of a managed namespace. */
export class NotManaged extends Error {}

/**
 * The names the template refuses because they are of the platform, deployed in this cluster or not (rq.managedChecks:
 * the services, their hosts and the ones of their APIs), and the ones whose dashboards have the uid <name>-logs.
 */
export const RESERVED = new Set(
  `cnoe secrets nodes pki iam segments continuity paas seaweedfs events protection observability activepieces headlamp whisker
  opsassistant secassistant functionalassistant architectassistant developerassistant operaton superset alfrescodms gravitee
  datahub wazuh misp shuffle intelmq argocd backstage iris grafana keycloak rabbitmq alfresco`.split(/\s+/),
);

export const appPath = (name: string) => `bootstrap/app-of-apps/apps/${name}.yaml`;
export const BRANCHES = 'console/paas-';
/** One prefix per application: `--` cannot be part of a name. */
export const branchPrefix = (name: string) => `${BRANCHES}${name}--`;
export const branchOf = (name: string, stamp: string) => `${branchPrefix(name)}${stamp}`;

export const NAME = /^[a-z][a-z0-9]{2,30}$/;
const SYSTEM = /^[a-z0-9][a-z0-9-]{1,62}$/;
const OWNER = /^[a-z0-9][a-z0-9-]{0,60}[a-z0-9]$/;
export const REPOSITORY = /^https:\/\/([A-Za-z0-9.-]+(?::[0-9]+)?)\/[A-Za-z0-9._~/-]+$/;
export const FOLDER = /^[a-z0-9][A-Za-z0-9._/-]*$/;
const SERVICE = /^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const CLASSIFICATION = /^[A-Z][A-Z_]{1,30}$/;

/** one line of text: no control character, so it stays one line in the file and in the pull request */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find(x => x === v);

/** Reads and checks what the form sends. hosts: where the repository may be (paas.repositoryHosts). */
export function readForm(body: unknown, opts: { hosts: string[] }): Form {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const bad: Record<string, string> = {};
  const line = (k: string, max: number) => {
    const v = text(b[k]);
    if (!v) bad[k] = 'Required.';
    else if (CONTROL.test(v)) bad[k] = 'One line of text.';
    else if (v.length > max) bad[k] = `At most ${max} characters.`;
    return v;
  };
  const name = text(b.name);
  if (!NAME.test(name)) bad.name = '3 to 31 lowercase letters or digits, starting with a letter.';
  const title = line('title', 80);
  const description = line('description', 300);
  const system = text(b.system);
  if (!SYSTEM.test(system) || system.endsWith('-')) bad.system = 'The name of a business service: lowercase letters, digits and dashes.';
  const owner = text(b.owner);
  if (!OWNER.test(owner)) bad.owner = 'The name of a team of the catalogue: lowercase letters, digits and dashes.';
  const tier = oneOf(TIERS, b.tier);
  if (!tier) bad.tier = `One of ${TIERS.join(', ')}.`;
  const dataClassification = text(b.dataClassification);
  if (!CLASSIFICATION.test(dataClassification)) bad.dataClassification = 'A level of the scale of the zone, in capital letters.';

  const repository = text(b.repository);
  const host = REPOSITORY.exec(repository)?.[1]?.toLowerCase();
  if (!host || repository.includes('..')) bad.repository = 'The https address of the repository, with no user in it.';
  else if (!opts.hosts.length) bad.repository = 'This portal has no repository host configured yet (paas.repositoryHosts).';
  else if (!opts.hosts.some(h => h.toLowerCase() === host)) bad.repository = `The repository must be in ${opts.hosts.join(' or ')}.`;
  const path = text(b.path).replace(/\/+$/, '');
  if (!FOLDER.test(path) || path.includes('..')) bad.path = 'A folder of the repository, such as deploy.';
  const format = oneOf(FORMATS, b.format);
  if (!format) bad.format = `One of ${FORMATS.join(', ')}.`;
  const asked = Array.isArray(b.stages) ? b.stages : [];
  const stages = STAGES.filter(s => asked.includes(s));
  if (!stages.length) bad.stages = 'Choose at least one.';
  else if (asked.length !== stages.length) bad.stages = 'dev, pre and pro, each one once.';
  const size = oneOf(Object.keys(SIZES) as Size[], b.size);
  if (!size) bad.size = 'S, M or L.';

  let web: Form['web'];
  if (b.web !== undefined && b.web !== null) {
    const w = b.web as { service?: unknown; port?: unknown };
    const service = text(w.service);
    const port = typeof w.port === 'number' ? w.port : Number(text(w.port) || NaN);
    if (!SERVICE.test(service)) bad['web.service'] = 'The name of a Service of your manifests.';
    if (!Number.isInteger(port) || port < 1 || port > 65535) bad['web.port'] = 'A port from 1 to 65535.';
    web = { service, port };
  }
  const plan = oneOf(PLANS, b.plan);
  if (!plan) bad.plan = 'Choose one.';
  let reason: string | undefined;
  if (plan === 'none') reason = line('reason', 300);

  if (Object.keys(bad).length) throw new FormError(bad);
  return {
    name, title, description, system, newSystem: b.newSystem === true, owner, tier: tier!, dataClassification, repository, path,
    format: format!, stages, size: size!, ...(web ? { web } : {}), plan: plan!, ...(reason ? { reason } : {}),
  };
}

const backupOf = (f: Form) => ({ plan: f.plan, ...(f.plan === 'none' ? { reason: f.reason } : {}) });

/** Text somebody typed, always between quotes: Helm reads YAML 1.1, where a bare yes or 12:30 is not text. */
function quoted(v: string) {
  const scalar = new Scalar(v);
  scalar.type = Scalar.QUOTE_DOUBLE;
  return scalar;
}

/** The file of a new managed namespace, for one cluster (<zone>-<program>). */
export function fileOf(form: Form, cluster: string): string {
  const file = {
    name: form.name,
    title: form.title,
    description: form.description,
    system: form.system,
    ...(form.newSystem ? { systemInSpecs: false } : {}),
    owner: form.owner,
    environments: [cluster],
    tier: form.tier,
    dataClassification: form.dataClassification,
    namespace: {
      size: form.size,
      repository: form.repository,
      path: form.path,
      format: form.format,
      ...(form.web ? { web: form.web } : {}),
      stages: form.stages,
    },
    backup: backupOf(form),
  };
  return `# A managed namespace (Platform as a Service), asked for from the console. What each key is: README.md of this folder.\n${stringify(file, { lineWidth: 0, version: '1.1' })}`;
}

type Raw = Record<string, any>;
function readFile(content: string) {
  const doc = parseDocument(content);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error('The file is not valid YAML.');
  const raw = doc.toJS() as Raw;
  if (!raw.namespace || typeof raw.namespace !== 'object') throw new NotManaged('The file is not one of a managed namespace.');
  return { doc, raw };
}

/** The form of a file that exists, as it is written: whoever saves it again goes through readForm. */
export function formOf(content: string): Form {
  const { raw } = readFile(content);
  const n = raw.namespace as Raw;
  const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  return {
    name: str(raw.name),
    title: str(raw.title ?? raw.name),
    description: str(raw.description),
    system: str(raw.system),
    newSystem: raw.systemInSpecs === false,
    owner: str(raw.owner),
    tier: oneOf(TIERS, raw.tier) ?? 'bronze',
    dataClassification: str(raw.dataClassification),
    repository: str(n.repository),
    path: str(n.path).replace(/\/+$/, ''),
    format: oneOf(FORMATS, n.format) ?? 'yaml',
    stages: STAGES.filter(s => (Array.isArray(n.stages) ? n.stages : []).includes(s)),
    size: oneOf(Object.keys(SIZES) as Size[], n.size) ?? 'S',
    ...(n.web ? { web: { service: str(n.web.service), port: Number(n.web.port) } } : {}),
    plan: oneOf(PLANS, raw.backup?.plan) ?? 'none',
    ...(raw.backup?.reason ? { reason: str(raw.backup.reason) } : {}),
  };
}

/** The clusters a file names. */
export const clustersOf = (content: string): string[] => {
  const e = readFile(content).raw.environments;
  return Array.isArray(e) ? e.map(String) : [];
};

const shown = (v: unknown): string => {
  if (v === undefined || v === '') return 'none';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object' && v) return Object.values(v).join(':');
  return String(v);
};

/**
 * The file with what the form changes and nothing else: its comments, its order and the keys the form does not know
 * stay. The name does not change, and no stage goes: taking one out of the file deletes nothing in the cluster, so it
 * would only leave it with nobody looking after it (OPERATIONS.md of managed-namespace-oneke says how it is retired).
 */
export function changeFile(content: string, form: Form): { text: string; changes: string[] } {
  const { doc } = readFile(content);
  const was = formOf(content);
  if (form.name !== was.name) throw new FormError({ name: 'The name does not change: it is the one of its namespaces and of its project in Harbor.' });
  const gone = was.stages.filter(s => !form.stages.includes(s));
  if (gone.length) throw new FormError({ stages: `${gone.join(' and ')} cannot be taken out from here: it would go on running with nobody looking after it. Ask the platform team to retire it.` });
  const changes: string[] = [];
  const setText = (path: string[], to: string) => {
    const node = doc.getIn(path, true);
    const plain = /^[A-Za-z][A-Za-z0-9-]*$/.test(to) && !/^(y|n|yes|no|on|off|true|false|null)$/i.test(to);
    // the node that is there keeps its comment
    if (node instanceof Scalar) {
      node.value = to;
      node.type = plain ? Scalar.PLAIN : Scalar.QUOTE_DOUBLE;
    } else doc.setIn(path, plain ? to : quoted(to));
  };
  const set = (label: string, path: string[], from: unknown, to: unknown) => {
    if (JSON.stringify(from || undefined) === JSON.stringify(to || undefined)) return;
    changes.push(`${label}: ${shown(from)} -> ${shown(to)}`);
    if (to === undefined) doc.deleteIn(path);
    else if (typeof to === 'string') setText(path, to);
    else doc.setIn(path, doc.createNode(to));
  };
  set('title', ['title'], was.title, form.title);
  set('description', ['description'], was.description, form.description);
  set('business service', ['system'], was.system, form.system);
  if (was.system !== form.system && was.newSystem !== form.newSystem) {
    if (form.newSystem) doc.setIn(['systemInSpecs'], false);
    else doc.deleteIn(['systemInSpecs']);
  }
  set('owner', ['owner'], was.owner, form.owner);
  set('tier', ['tier'], was.tier, form.tier);
  set('data classification', ['dataClassification'], was.dataClassification, form.dataClassification);
  set('size', ['namespace', 'size'], was.size, form.size);
  set('repository', ['namespace', 'repository'], was.repository, form.repository);
  set('folder', ['namespace', 'path'], was.path, form.path);
  set('format', ['namespace', 'format'], was.format, form.format);
  if (JSON.stringify(was.web) !== JSON.stringify(form.web)) {
    changes.push(`web address: ${shown(was.web)} -> ${shown(form.web)}`);
    if (form.web) doc.setIn(['namespace', 'web'], doc.createNode({ service: quoted(form.web.service), port: form.web.port }));
    else doc.deleteIn(['namespace', 'web']);
  }
  set('stages', ['namespace', 'stages'], was.stages, form.stages);
  set('backup plan', ['backup', 'plan'], was.plan, form.plan);
  set('reason of no backup', ['backup', 'reason'], was.reason, form.plan === 'none' ? form.reason : undefined);
  if (!changes.length) throw new FormError({}, 'Nothing changes.');
  return { text: doc.toString({ lineWidth: 0 }), changes };
}

/** Text that somebody typed, for the Markdown of a pull request: no link, no mention, no HTML. */
const quote = (v: string) => v.replace(/[\\`*_{}[\]()#+!|<>~]/g, '\\$&').replace(/@/g, '@\u200b');
const sizeText = (s: Size) => `${s} (${SIZES[s].cpu} CPU, ${SIZES[s].memoryGi} GiB, ${SIZES[s].diskGi} GiB of disk, per stage)`;

export function requestText(form: Form, cluster: string, by: string): { title: string; body: string } {
  const total = form.stages.length;
  return {
    title: `console: managed namespace ${form.name} (${form.stages.join(', ')}, size ${form.size})`,
    body: [
      // who asks goes first: consolePulls.ts takes the first "by user:..." of the text, and a title may say anything
      `Asked for from the console by ${by}.`,
      '',
      `A managed namespace for **${quote(form.title)}**:`,
      '',
      `> ${quote(form.description)}`,
      '',
      `- Cluster: \`${cluster}\` · stages: ${form.stages.join(', ')}`,
      `- Size: ${sizeText(form.size)}: ${SIZES[form.size].cpu * total} CPU and ${SIZES[form.size].memoryGi * total} GiB in all. Check that the cluster has the room.`,
      `- Owner: \`${form.owner}\` · business service: \`${form.system}\`${form.newSystem ? ' (new)' : ''} · tier: ${form.tier} · data: ${form.dataClassification}`,
      `- Repository: \`${form.repository}\`, folder \`${form.path}\`, ${form.format}`,
      `- Web address: ${form.web ? `Service \`${form.web.service}\`, port ${form.web.port}` : 'none'}`,
      `- Backup plan: ${form.plan}${form.reason ? ` (${quote(form.reason)})` : ''}`,
      '',
      '**Merging it is the approval.** Argo CD then makes the namespaces. Three things are still by hand',
      '(`charts/managed-namespace-oneke/OPERATIONS.md`):',
      '',
      `1. On the host of Harbor: \`sudo ./harbor/install-harbor.sh app ${form.name} --pull-robot --push-robot --cluster ${cluster}\` (the last part lets the portal read its images and their SBOM)`,
      '2. The pull secret `harbor-pull` in each namespace.',
      `3. Give the team its credential to push images, by a safe way (\`push-robot-app-${form.name}.json\`, made by step 1).`,
    ].join('\n'),
  };
}

export function changeText(form: Form, changes: string[], by: string): { title: string; body: string } {
  return {
    title: `console: change managed namespace ${form.name}`,
    body: [
      `Asked for from the console by ${by}: changes of the managed namespace \`${form.name}\`.`,
      '',
      ...changes.map(c => `- ${quote(c)}`),
      '',
      '**Merging it is the approval.** Argo CD applies it. A new stage also needs its pull secret (`charts/managed-namespace-oneke/OPERATIONS.md`).',
    ].join('\n'),
  };
}
