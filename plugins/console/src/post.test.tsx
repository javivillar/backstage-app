import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { TestApiProvider } from '@backstage/test-utils';
import { render } from '@testing-library/react';
import { PostError, useClusterPost } from './post';

/** What a change throws when the backend answers this. */
async function refusal(body: string, status: number): Promise<PostError> {
  let post: ReturnType<typeof useClusterPost> | undefined;
  const Uses = () => { post = useClusterPost(); return null; };
  render(<TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async () => 'http://b' }], [fetchApiRef, { fetch: async () => new Response(body, { status, statusText: 'Status' }) }]]}><Uses /></TestApiProvider>);
  return post!('/x', {}).then(() => { throw new Error('it was not refused'); }, e => e);
}

it.each<[string, string, string]>([
  ['the words of the backend', '{"error":"No."}', 'No.'],
  ['the message of an error of Backstage', '{"error":{"name":"PayloadTooLargeError","message":"request entity too large"}}', 'request entity too large'],
  ['the status, without words', '<html>', '413 Status'],
  ['the status, with an error that says nothing', '{"error":{}}', '413 Status'],
])('throws %s', async (_, body, message) => expect(await refusal(body, 413)).toMatchObject({ message, status: 413 }));
