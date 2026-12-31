import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';

/** The answer of a change asked from the console: a pull request to review, or done (committed). */
export type PostAnswer = { ok: boolean; message?: string; pull?: { number: number; url: string } };

/** A refused change: the reason in message, and all that the backend said (a code, for the pages that word it themselves). */
export class PostError extends Error {
  constructor(message: string, readonly status: number, readonly answer: Record<string, unknown>) {
    super(message);
  }
}

/** What the backend answered, or its refusal thrown. */
async function answerOf(res: Response): Promise<unknown> {
  const answer = await res.json().catch(() => ({}));
  // an error that Backstage makes by itself is { error: { name, message } }
  const said = typeof answer.error === 'string' ? answer.error : answer.error?.message;
  if (!res.ok) throw new PostError(said || `${res.status} ${res.statusText}`, res.status, answer);
  return answer;
}

/** POST to /api/cluster<path>; throws the backend's reason (PostError), or the error of fetch when there is no answer. */
export function useClusterPost() {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  return async (path: string, body: Record<string, unknown>): Promise<PostAnswer> => {
    const res = await fetch(`${await discovery.getBaseUrl('cluster')}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await answerOf(res)) as PostAnswer;
  };
}

/** GET /api/cluster<path> once, when something is asked for; throws as useClusterPost. A page that follows something has useClusterGet. */
export function useClusterRead() {
  const discovery = useApi(discoveryApiRef);
  const { fetch } = useApi(fetchApiRef);
  return async (path: string): Promise<unknown> => answerOf(await fetch(`${await discovery.getBaseUrl('cluster')}${path}`));
}
