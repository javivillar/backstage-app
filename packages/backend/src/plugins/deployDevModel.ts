import { isMap, isScalar, type Document } from 'yaml';
import { PR_PREFIX } from './clusterVms';
import type { CheckRun } from './consolePulls';
import { ChangeError, parse } from './manageModel';

/**
 * Deploy to dev (the tab IDE of an application): what may be deployed, what the change is, and when the console may
 * merge it. Only functions of what was read; deployDev.ts reads and writes. Design: refresquito-services,
 * docs/superpowers/specs/2027-01-02-deploy-to-dev-design.md.
 */

/** The branch of a deployment: console/deploy-<application>.dev-<time>. The point ends the name: pets is not pets-two. */
export const slugOf = (app: string) => `deploy-${app}.dev`;
export const branchPrefix = (app: string) => `${PR_PREFIX}${slugOf(app)}-`;
const BRANCH = new RegExp(`^${PR_PREFIX}deploy-([a-z0-9-]+)\\.dev-[0-9a-z]+$`);
export const appOfBranch = (branch: string): string | undefined => BRANCH.exec(branch)?.[1];
export const appPath = (app: string) => `bootstrap/app-of-apps/apps/${app}.yaml`;

/** The checks of refresquito-services that a deployment must pass: they draw the whole platform with the new file. */
export const REQUIRED = ['check', 'python-app', 'spring-app'];
/** GitHub lists no more files than these in a comparison: with so many, some may not be there. */
const MAX_FILES = 300;

export type NamedCheck = CheckRun & { name: string };
export type Blocker = 'noPull' | 'checksRunning' | 'checksFailed' | 'noImages' | 'framework' | 'tooManyFiles';

const devTag = (doc: Document) => doc.getIn(['stages', 'dev', 'tag'], true);
const text = (v: unknown) => (v === undefined || v === null ? undefined : String(v));

/** What the file of an application says of its repository, its version in dev and its clusters. */
export function readApp(file: string): { repository?: string; devTag?: string; environments: string[] } {
  const doc = parse(file);
  if (!isMap(doc.contents)) throw new ChangeError(422, 'The file of the application is empty.');
  const tag = devTag(doc);
  const environments = (doc.toJS() as { environments?: unknown }).environments;
  return {
    repository: text(doc.get('repository')),
    // as it is written: a commit of digits is not a number
    devTag: isScalar(tag) ? tag.source ?? text(tag.value) : undefined,
    environments: Array.isArray(environments) ? environments.map(String) : [],
  };
}

/** The same file with another version in dev: only that value changes, always between quotes. */
export function setDevTag(file: string, tag: string): string {
  const at = devTag(parse(file));
  if (!isScalar(at) || !at.range) throw new ChangeError(404, 'This application has no stage dev in its file.');
  return `${file.slice(0, at.range[0])}"${tag}"${file.slice(at.range[1])}`;
}

const GOOD = new Set(['success', 'skipped', 'neutral']);
const running = (c: NamedCheck) => c.status !== 'completed';
const failed = (c: NamedCheck) => !running(c) && !GOOD.has(c.conclusion ?? '');

/** Why a version may not go to dev; empty: it may. files: what changes from the version in dev. */
export function versionBlockers(v: { pull?: { number: number }; checks: NamedCheck[]; files: string[] }): Blocker[] {
  const out: Blocker[] = [];
  if (!v.pull) out.push('noPull');
  const images = v.checks.find(c => c.name === 'images');
  if (v.checks.some(failed)) out.push('checksFailed');
  else if (!images || v.checks.some(running)) out.push('checksRunning');
  else if (images.conclusion !== 'success') out.push('noImages');
  if (v.files.length >= MAX_FILES) out.push('tooManyFiles');
  else if (v.files.some(f => f.startsWith('vendor/'))) out.push('framework');
  return out;
}

/** Whether a migration of the database is among the files: Alembic (Python) or Flyway (Spring). */
export const changesDatabase = (files: string[]) => files.some(f => /(^|\/)(migrations\/versions|db\/migration)\//.test(f));

export type Verdict = { do: 'merge' } | { do: 'wait' | 'stop'; why: string };

/** Whether the console may merge a deployment: only the change it knows how to make, with everything passed. */
export function mergeVerdict(p: { files: string[]; path: string; base: string; head: string; mergeable?: string; checks: NamedCheck[]; version: Blocker[] }): Verdict {
  const stop = (why: string): Verdict => ({ do: 'stop', why });
  const wait = (why: string): Verdict => ({ do: 'wait', why });
  if (p.files.length !== 1 || p.files[0] !== p.path) return stop('it changes something else than the file of the application');
  let same = false;
  try {
    const before = readApp(p.base).devTag;
    const after = readApp(p.head).devTag;
    same = !!after && after !== before && setDevTag(p.base, after) === p.head;
  } catch {
    // not a file of an application: nothing the console wrote
  }
  if (!same) return stop('it changes something else than the version in dev');
  const version = p.version.filter(b => b !== 'checksRunning');
  if (version.length) return stop(`its version may not be deployed: ${version.join(', ')}`);
  if (p.version.length) return wait('the checks of its version run');
  if (p.mergeable === 'dirty') return stop('it has conflicts');
  const bad = p.checks.filter(c => failed(c) || (!running(c) && REQUIRED.includes(c.name) && c.conclusion !== 'success'));
  if (bad.length) return stop(`these checks did not pass: ${bad.map(c => c.name).join(', ')}`);
  if (p.checks.some(running) || REQUIRED.some(n => !p.checks.some(c => c.name === n))) return wait('its checks run');
  return p.mergeable === 'clean' ? { do: 'merge' } : wait(`GitHub says: ${p.mergeable ?? 'unknown'}`);
}
