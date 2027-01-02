import { isMap, isScalar, type Document, visit } from 'yaml';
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
/**
 * notBuilt: nothing builds its images, yet or until somebody starts it by hand; notAhead: it does not come after the
 * version in dev, so what changes between them is not known.
 */
export type Blocker = 'noPull' | 'notBuilt' | 'checksRunning' | 'checksFailed' | 'noImages' | 'notAhead' | 'framework' | 'tooManyFiles';
/** The blockers that go away by themselves or with a build. */
const PASSING: Blocker[] = ['checksRunning', 'notBuilt'];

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
  const doc = parse(file);
  let shared = false;
  visit(doc, { Alias: () => { shared = true; return visit.BREAK; } });
  // the same value may be used by another stage: changing dev would change it too
  if (shared) throw new ChangeError(422, 'The file of the application uses an alias of YAML (*name): change its version by hand.');
  const at = devTag(doc);
  if (!isScalar(at) || !at.range) throw new ChangeError(404, 'This application has no stage dev in its file.');
  return `${file.slice(0, at.range[0])}"${tag}"${file.slice(at.range[1])}`;
}

const GOOD = new Set(['success', 'skipped', 'neutral']);
const running = (c: NamedCheck) => c.status !== 'completed';
const failed = (c: NamedCheck) => !running(c) && !GOOD.has(c.conclusion ?? '');

/** Why a version may not go to dev; empty: it may. files: what changes from the version in dev; status: how GitHub says they compare. */
export function versionBlockers(v: { pull?: { number: number }; checks: NamedCheck[]; files: string[]; status?: string }): Blocker[] {
  const out: Blocker[] = [];
  if (!v.pull) out.push('noPull');
  if (v.checks.some(failed)) out.push('checksFailed');
  else if (v.checks.some(running)) out.push('checksRunning');
  else if (!v.checks.some(c => c.name === 'images')) out.push('notBuilt');
  else if (!v.checks.some(c => c.name === 'images' && c.conclusion === 'success')) out.push('noImages');
  if (v.status !== 'ahead') out.push('notAhead');
  if (v.files.length >= MAX_FILES) out.push('tooManyFiles');
  else if (v.files.some(f => f.startsWith('vendor/'))) out.push('framework');
  return out;
}

/** Whether a migration of the database is among the files: Alembic (Python) or Flyway (Spring). */
export const changesDatabase = (files: string[]) => files.some(f => /(^|\/)(migrations\/versions|db\/migration)\//.test(f));

/** Why a deployment is not merged, for the tab to say it; detail: what it was, as GitHub or the code names it. */
export type Why = 'otherChange' | 'version' | 'conflicts' | 'checksFailed' | 'checksRunning' | 'github' | 'notTaken' | 'unread';
export type Verdict = { do: 'merge' } | { do: 'wait' | 'stop'; why: Why; detail?: string };

/** Whether the console may merge a deployment: only the change it knows how to make, with everything passed. */
export function mergeVerdict(p: { files: string[]; path: string; base: string; head: string; mergeable?: string; checks: NamedCheck[]; version: Blocker[] }): Verdict {
  const say = (what: 'wait' | 'stop') => (why: Why, detail?: string): Verdict => ({ do: what, why, ...(detail ? { detail } : {}) });
  const stop = say('stop');
  const wait = say('wait');
  if (p.files.length !== 1 || p.files[0] !== p.path) return stop('otherChange');
  let same = false;
  try {
    const before = readApp(p.base).devTag;
    const after = readApp(p.head).devTag;
    same = !!after && after !== before && setDevTag(p.base, after) === p.head;
  } catch {
    // not a file of an application: nothing the console wrote
  }
  if (!same) return stop('otherChange');
  const version = p.version.filter(b => !PASSING.includes(b));
  if (version.length) return stop('version', version.join(', '));
  if (p.version.length) return wait('version', p.version.join(', '));
  if (p.mergeable === 'dirty') return stop('conflicts');
  const bad = p.checks.filter(failed);
  if (bad.length) return stop('checksFailed', bad.map(c => c.name).join(', '));
  // a run that skips them (a label was added) comes beside the one that passed them
  if (p.checks.some(running) || REQUIRED.some(n => !p.checks.some(c => c.name === n && c.conclusion === 'success'))) return wait('checksRunning');
  return p.mergeable === 'clean' ? { do: 'merge' } : wait('github', p.mergeable ?? 'unknown');
}
