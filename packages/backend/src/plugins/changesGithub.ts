/**
 * Reads from GitHub what the register of changes needs (changesModel.ts): the pull requests of a repository with who
 * merged and reviewed each, their checks and files, and the commits of its main branch.
 *
 * One GraphQL request for a page of 50 pull requests and one for the commits, whatever the number of pull requests
 * (the REST API needs three requests for each one). Reading a busy repository takes several seconds, so what was read
 * is answered at once: when it is older than two minutes it is read again behind, for the next one who asks. Refresh
 * waits for GitHub, and so does a request that finds what was read older than ten minutes (the plugin reads again
 * every five, so that does not happen while GitHub answers).
 */
import type { RawCommit, RawPull } from './changesModel';

const PULLS = `query($owner:String!,$name:String!,$base:String!,$after:String){
  repository(owner:$owner,name:$name){
    pullRequests(first:50,after:$after,baseRefName:$base,orderBy:{field:UPDATED_AT,direction:DESC}){
      pageInfo{hasNextPage endCursor}
      nodes{ number title url body createdAt mergedAt closedAt updatedAt state isDraft mergeable headRefName
        author{login} mergedBy{login} mergeCommit{oid}
        reviews(first:20,states:[APPROVED]){nodes{author{login} submittedAt}}
        commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
        additions deletions changedFiles
        files(first:40){nodes{path additions deletions}}
      }
    }
  }
}`;
const COMMITS = `query($owner:String!,$name:String!,$ref:String!,$since:GitTimestamp!){
  repository(owner:$owner,name:$name){
    ref(qualifiedName:$ref){ target{ ... on Commit{ history(first:100,since:$since){
      nodes{ oid messageHeadline committedDate url additions deletions changedFilesIfAvailable author{name user{login}} associatedPullRequests(first:1){totalCount} }
    } } } }
  }
}`;

type PullsData = { repository?: { pullRequests?: { pageInfo: { hasNextPage: boolean; endCursor?: string }; nodes: RawPull[] } } };
type CommitsData = { repository?: { ref?: { target?: { history?: { nodes: RawCommit[] } } } } };

const TTL_MS = 120_000;
/** what was read is never answered when older than this: the request waits for GitHub instead */
const MAX_STALE_MS = 600_000;
/** pages of 50 pull requests read at most for a repository */
const MAX_PAGES = 4;

export class ChangeReader {
  private kept = new Map<string, { at: number; value: { pulls: RawPull[]; commits: RawCommit[] } }>();
  private reading = new Map<string, Promise<{ pulls: RawPull[]; commits: RawCommit[] }>>();

  constructor(
    private readonly token: string | undefined,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private async query<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.fetchFn('https://api.github.com/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
    // a field the token may not read (the checks) comes back null with an error: what was read is still used
    if (!body.data) throw new Error(body.errors?.[0]?.message ?? 'GitHub gave no data');
    return body.data;
  }

  /**
   * The pull requests of `repo` (owner/name) against `branch` that moved in the last `days` days, with every one
   * still open among the 200 last updated, and the commits of the branch of those days.
   */
  async read(repo: string, branch: string, days: number, fresh = false): Promise<{ pulls: RawPull[]; commits: RawCommit[] }> {
    const key = `${repo} ${branch} ${days}`;
    const hit = this.kept.get(key);
    const age = hit ? this.now() - hit.at : Infinity;
    if (hit && !fresh && age < MAX_STALE_MS) {
      // a little old: answered as it is, and read again for the next request (a failure keeps what there was)
      if (age >= TTL_MS) this.once(key, repo, branch, days).catch(() => undefined);
      return hit.value;
    }
    return this.once(key, repo, branch, days);
  }

  /** One reading at a time for a repository: who asks meanwhile waits for the same one. */
  private once(key: string, repo: string, branch: string, days: number) {
    let p = this.reading.get(key);
    if (!p) {
      p = this.fetchAll(key, repo, branch, days).finally(() => this.reading.delete(key));
      this.reading.set(key, p);
    }
    return p;
  }

  private async fetchAll(key: string, repo: string, branch: string, days: number): Promise<{ pulls: RawPull[]; commits: RawCommit[] }> {
    const [owner, name] = repo.split('/');
    const since = this.now() - days * 86_400_000;
    const pulls: RawPull[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await this.query<PullsData>(PULLS, { owner, name, base: branch, after });
      const got = data.repository?.pullRequests;
      if (!got) throw new Error(`The pull requests of ${repo} could not be read.`);
      pulls.push(...got.nodes);
      const last = got.nodes[got.nodes.length - 1];
      if (!got.pageInfo.hasNextPage || !last || Date.parse(last.updatedAt) < since) break;
      after = got.pageInfo.endCursor;
    }
    // the commits tell what reached the branch without a pull request; the register works without them
    const commits = await this.query<CommitsData>(COMMITS, { owner, name, ref: `refs/heads/${branch}`, since: new Date(since).toISOString() })
      .then(d => d.repository?.ref?.target?.history?.nodes ?? [])
      .catch(() => [] as RawCommit[]);
    const value = { pulls, commits };
    this.kept.set(key, { at: this.now(), value });
    return value;
  }
}
