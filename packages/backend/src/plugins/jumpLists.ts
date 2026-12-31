/**
 * The change of a jump server that exists (design 2026-12-31, phase 1): who logs in and from which networks. It is the
 * request file of the server, configuration/servers/<zone>-<programme>-jump.json, rewritten by pull request; the host
 * delivers it to the running VM (server-update) and the server reads it from OneGate, without a restart. A server made
 * by hand has no file: taking it over writes it as the server is now, each key compared by its fingerprint.
 */
import { createHash } from 'node:crypto';
import { hasPull, ipv4Network, type JumpOperator, jumpListErrors, type ServerFile, serverSlug } from './clusterServers';
import type { ClusterServer, ZoneView } from './clusterZone';
import type { ConsolePull } from './clusterVms';

/** A server file as read from GitHub: with its path and the sha of its content. */
export type GitFile = ServerFile & { file?: string; sha?: string };
/** base: the sha of the file the form was filled from, '' when there was none (requested_at does not move when somebody edits it by hand). */
export type JumpChange = { zone: string; program: string; admin_cidrs?: unknown; operators?: unknown; base: string };

/** The slug of the branch of a change (serverSlug: of a new server, or of its deletion). */
export const jumpSetSlug = (zone: string, program: string) => `serverset-${zone}-${program}-jump`;

/** The SHA256 fingerprint of a public key line, as ssh-keygen -l prints it; '' when it is not one. */
export function keyFingerprint(line: string): string {
  const blob = String(line).trim().split(/\s+/)[1];
  if (!blob || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob) || blob.length % 4 !== 0) return '';
  return `SHA256:${createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64').replace(/=+$/, '')}`;
}

/** The files as the console shows them: each operator with the fingerprint of its key. */
export const withFingerprints = (files: ServerFile[]): ServerFile[] =>
  files.map(f => (Array.isArray(f.operators) ? { ...f, operators: f.operators.map(o => ({ ...o, fingerprint: keyFingerprint(o?.ssh_key) })) } : f));

const normal = (cidr: string) => {
  const n = ipv4Network(cidr);
  return n ? `${n.net}/${n.prefix}` : cidr;
};
const sameNetworks = (a: string[], b: string[]) => {
  const [x, y] = [new Set(a.map(normal)), new Set(b.map(normal))];
  return x.size === y.size && [...x].every(c => y.has(c));
};
const sameOperators = (a: JumpOperator[], b: JumpOperator[]) => a.length === b.length && a.every(o => b.some(p => p.name === o.name && p.ssh_key === o.ssh_key));

/** The file of a server made by hand, as the VM is now; the lists asked must be the ones it has. */
function takeOver(server: ClusterServer, id: string, cidrs: string[], operators: JumpOperator[]): Partial<ServerFile> | string {
  const then = 'take it over as it is, and change it afterwards.';
  if (!server.operatorKeys) return 'The host does not publish the fingerprints of the keys yet: update its tooling first.';
  const data = server.disks.find(d => d.kind === 'data')?.gb;
  if (typeof server.cpu !== 'number' || typeof server.memoryMb !== 'number' || typeof data !== 'number') return `The host does not publish the size of the jump server of ${id}.`;
  for (const now of server.operatorKeys) {
    const o = operators.find(x => x.name === now.name);
    if (!o) return `${now.name} is an operator now and is missing: ${then}`;
    if (keyFingerprint(o.ssh_key) !== now.fingerprint) return `The key of ${now.name} is not the one the jump server has now: ${then}`;
  }
  const extra = operators.find(o => !server.operatorKeys!.some(k => k.name === o.name));
  if (extra) return `${extra.name} is not an operator now: ${then}`;
  if (!sameNetworks(cidrs, server.adminCidrs ?? [])) return `The networks are not the ones the jump server has now: ${then}`;
  return { cpu: server.cpu, memory_mb: server.memoryMb, data_gb: data };
}

/** The new file of the jump server, or why it cannot be changed. files: the server files in git; pulls: the open pull requests. */
export function changeJump(view: ZoneView, files: GitFile[], pulls: Array<Pick<ConsolePull, 'branch'>>, req: JumpChange, user: string): ServerFile | string {
  const { zone, program } = req;
  const id = `${zone}/${program}`;
  const file = files.find(f => f.zone === zone && f.program === program && f.kind === 'jump');
  const server = view.zones.find(z => z.name === zone)?.programs.find(p => p.name === program)?.servers?.jump;
  if (!file && !server && view.opennebula !== false) return `There is no jump server in ${id}: create it first.`;
  if (file?.delete || hasPull(pulls, serverSlug(zone, program, 'jump', true))) return `The deletion of the jump server of ${id} is already asked.`;
  if (!server && view.opennebula === false) return 'OpenNebula does not answer the host: try again when it does.';
  if (!server) return `The jump server of ${id} is not created yet: change it when it runs.`;
  if (hasPull(pulls, jumpSetSlug(zone, program))) return `There is already a change of the jump server of ${id} waiting: finish or cancel it first.`;
  if ((file?.sha ?? '') !== req.base) return `Somebody changed the jump server of ${id} meanwhile: reload the page.`;
  const errors = jumpListErrors(view, req.admin_cidrs, req.operators);
  if (errors.length) return `The lists of the jump server: ${errors.join('; ')}.`;
  const cidrs = req.admin_cidrs as string[];
  // only what the file has: the page adds the fingerprint of each key
  const operators = (req.operators as JumpOperator[]).map(({ name, ssh_key }) => ({ name, ssh_key }));
  const asked = { admin_cidrs: cidrs, operators, requested_by: user, requested_at: new Date().toISOString() };
  if (!file) {
    const base = takeOver(server, id, cidrs, operators);
    return typeof base === 'string' ? base : { zone, program, kind: 'jump', ...base, ...asked };
  }
  if (sameNetworks(cidrs, file.admin_cidrs ?? []) && sameOperators(operators, file.operators ?? [])) return `Nothing changes in the jump server of ${id}.`;
  const { file: _path, sha: _sha, ...clean } = file;
  return { ...clean, ...asked };
}

export const jumpMessage = (f: Pick<ServerFile, 'zone' | 'program'>) => `console: change the jump server of ${f.zone}/${f.program}`;

/** What the text of the pull request repeats of the file: the operators by name and fingerprint, never the keys. */
export const jumpFields = (f: ServerFile) => ({ zone: f.zone, program: f.program, kind: f.kind, admin_cidrs: f.admin_cidrs, operators: (f.operators ?? []).map(o => ({ name: o.name, fingerprint: keyFingerprint(o.ssh_key) })) });

/** What changes, line by line, and what happens after the merge. */
export function jumpPullText(before: ServerFile | undefined, after: ServerFile): string {
  const lines: string[] = [];
  if (!before) lines.push('The jump server was made by hand and had no file: this one says what it has now, so nothing changes on it.');
  else {
    const [old, now] = [before.operators ?? [], after.operators ?? []];
    for (const o of now) {
      const was = old.find(x => x.name === o.name);
      if (!was) lines.push(`- Operator \`${o.name}\` added: ${keyFingerprint(o.ssh_key)}`);
      else if (was.ssh_key !== o.ssh_key) lines.push(`- Operator \`${o.name}\`, key changed: ${keyFingerprint(was.ssh_key)} → ${keyFingerprint(o.ssh_key)}`);
    }
    for (const o of old) if (!now.some(x => x.name === o.name)) lines.push(`- Operator \`${o.name}\` removed`);
    const [from, to] = [before.admin_cidrs ?? [], after.admin_cidrs ?? []];
    for (const c of to) if (!from.some(x => normal(x) === normal(c))) lines.push(`- Network \`${c}\` added`);
    for (const c of from) if (!to.some(x => normal(x) === normal(c))) lines.push(`- Network \`${c}\` removed`);
  }
  return `${lines.join('\n')}\n\nOnce merged, the host delivers it within 5 minutes and the server reads it within 1 minute, without a restart. The sessions of a removed operator end.\n`;
}
