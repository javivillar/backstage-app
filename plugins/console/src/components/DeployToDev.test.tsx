import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '../i18n';
import { DeployToDev } from './DeployToDev';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const STATE = {
  stage: true, canWrite: true, readOnly: false, merges: true, environments: ['nato-sirtap', 'nato-cistest'], same: false, blockers: [] as string[], database: false, live: true,
  dev: { sha: OLD, title: 'The first one' },
  main: { sha: NEW, title: 'Fix the weight of a pet', pull: { number: 4, url: 'https://github.com/o/pets/pull/4' } },
  commits: [{ sha: 'c'.repeat(40), title: 'the weight has two decimals' }],
};
const OPEN = { number: 9, title: 'Deploy to dev: pets', url: 'https://github.com/o/r/pull/9', branch: 'console/deploy-pets.dev-z', created: '2027-01-02T10:00:00Z', by: 'ana', state: 'checking', cancel: true };

let sent: Array<{ url: string; body: unknown }>;
let reads: number;
async function show(state: object | number | (() => object | number), o: { pulls?: object[]; post?: [number, object]; lang?: 'en' | 'es' } = {}) {
  sent = [];
  reads = 0;
  const pulls = o.pulls ?? [];
  const fetch = async (url: string, init?: { method?: string; body?: string }) => {
    const answer = (status: number, body: unknown) => ({ ok: status < 400, status, statusText: '', json: async () => body });
    if (init?.method === 'POST') {
      sent.push({ url, body: JSON.parse(init.body ?? '{}') });
      const [status, body] = o.post ?? [200, { pull: { number: 9, url: OPEN.url } }];
      if (status === 200) pulls.push(OPEN);
      return answer(status, body);
    }
    if (url.includes('/pulls')) return answer(200, { pulls });
    reads++;
    const now = typeof state === 'function' ? state() : state;
    if (typeof now === 'number') return answer(now, { error: 'GitHub answered 500 for o/pets.' });
    // the deployment asked for here is under way from then on
    return answer(200, { ...now, ...(sent.length && (o.post?.[0] ?? 200) === 200 ? { open: { number: 9 } } : {}) });
  };
  await renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (n: string) => `http://${n}` }], [fetchApiRef, { fetch } as never]]}>
      <I18nProvider forced={o.lang ?? 'en'}>
        <DeployToDev app="pets" />
      </I18nProvider>
    </TestApiProvider>,
  );
}
const button = () => screen.findByRole('button', { name: 'Deploy to dev' });

describe('Deploy to dev', () => {
  it('shows both versions and where it goes, and deploys the version shown only after asking', async () => {
    await show(STATE);
    const b = await button();
    expect(b).toBeEnabled();
    expect(screen.getByText('aaaaaaa')).toBeInTheDocument();
    expect(screen.getByText('bbbbbbb')).toBeInTheDocument();
    expect(screen.getByText('Fix the weight of a pet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /#4/ })).toHaveAttribute('href', 'https://github.com/o/pets/pull/4');
    expect(screen.getByText('nato-sirtap, nato-cistest')).toBeInTheDocument();
    fireEvent.click(b);
    const ask = screen.getByRole('alertdialog');
    expect(within(ask).getByText('the weight has two decimals')).toBeInTheDocument();
    expect(within(ask).queryByText(/database/)).not.toBeInTheDocument();
    expect(sent).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Deploy' }));
    await waitFor(() => expect(sent).toEqual([{ url: 'http://deploy-dev/pets', body: { sha: NEW } }]));
    // and it is followed: the change is listed and there is no second one
    expect(await screen.findByText('#9')).toBeInTheDocument();
    await waitFor(async () => expect(await button()).toBeDisabled());
  });

  it('sends nothing when the answer is no', async () => {
    await show(STATE);
    fireEvent.click(await button());
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it('warns when the database changes', async () => {
    await show({ ...STATE, database: true });
    fireEvent.click(await button());
    expect(screen.getByText(/Going back to the earlier version does not undo the change of the database/)).toBeInTheDocument();
  });

  it.each([
    ['noPull', /did not come from a merged pull request/],
    ['notBuilt', /are not built yet/],
    ['notAhead', /does not come after/],
    ['checksRunning', /still being tested or built/],
    ['checksFailed', /checks failed/],
    ['noImages', /images were not built/],
    ['framework', /framework changed/],
    ['tooManyFiles', /too many files/],
  ])('says why it is off: %s', async (blocker, why) => {
    await show({ ...STATE, blockers: [blocker] });
    expect(await button()).toBeDisabled();
    expect(screen.getByText(why)).toBeInTheDocument();
  });

  it('has nothing to deploy when dev has the last version', async () => {
    await show({ ...STATE, same: true, main: { ...STATE.main, sha: OLD }, commits: [] });
    expect(await screen.findByText('Development already has the last version.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deploy to dev' })).not.toBeInTheDocument();
  });

  it('says when this cluster does not run it yet, and looks again until it does', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'setImmediate', 'nextTick'] });
    try {
      let live = false;
      await show(() => ({ ...STATE, same: true, live }));
      expect(await screen.findByText(/is being deployed/)).toBeInTheDocument();
      const before = reads;
      live = true;
      await act(async () => jest.advanceTimersByTimeAsync(31_000));
      expect(reads).toBe(before + 1);
      expect(await screen.findByText('Running')).toBeInTheDocument();
      await act(async () => jest.advanceTimersByTimeAsync(120_000));
      expect(reads).toBe(before + 1);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([['without dev', { stage: false }], ['that the platform does not know', 404]])('draws nothing for an application %s', async (_what, state) => {
    await show(state);
    await waitFor(() => expect(reads).toBe(1));
    expect(screen.queryByText('Deploy to development')).not.toBeInTheDocument();
  });

  it.each([
    ['to somebody else', { canWrite: false }, /team that owns this application/],
    ['in a portal that only reads', { readOnly: true }, /This portal cannot change the platform/],
  ])('says who may, without a button, %s', async (_what, more, why) => {
    await show({ ...STATE, ...more });
    expect(await screen.findByText(why)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deploy to dev' })).not.toBeInTheDocument();
  });

  it('says that a person merges it when the console does not', async () => {
    await show({ ...STATE, merges: false });
    await button();
    expect(screen.getByText(/Somebody has to merge it in GitHub/)).toBeInTheDocument();
  });

  it('says why it could not be read', async () => {
    await show(500);
    expect(await screen.findByText(/GitHub answered 500/)).toBeInTheDocument();
  });

  it('says why it was refused, and reads again', async () => {
    await show(STATE, { post: [409, { error: 'That is no longer the last version: look at it again.' }] });
    fireEvent.click(await button());
    fireEvent.click(screen.getByRole('button', { name: 'Deploy' }));
    expect(await screen.findByText(/no longer the last version/)).toBeInTheDocument();
    await waitFor(() => expect(reads).toBe(2));
  });

  it.each([
    [{ why: 'notTaken', detail: 'Merge commits are not allowed' }, /GitHub did not accept the merge: Merge commits are not allowed/],
    [{ why: 'version', detail: 'framework' }, /framework changed/],
    [{ why: 'version', detail: 'notBuilt' }, /are not built yet/],
    [{ why: 'checksFailed', detail: 'check' }, /did not pass: check/],
    [{ why: 'otherChange' }, /changes something else/],
    [{}, /already a deployment under way/],
  ])('says why the one under way is not merged: %j', async (held, why) => {
    await show({ ...STATE, open: { number: 9, ...held } });
    expect(await button()).toBeDisabled();
    expect(screen.getByText(why)).toBeInTheDocument();
  });

  it('asks about what it showed, and deploys that, also when it changes meanwhile', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'setImmediate', 'nextTick'] });
    try {
      let now: object = { ...STATE, live: false };
      await show(() => now);
      fireEvent.click(await button());
      now = { ...STATE, live: false, database: true, main: { ...STATE.main, sha: 'd'.repeat(40) }, commits: [{ sha: 'e'.repeat(40), title: 'another' }] };
      await act(async () => jest.advanceTimersByTimeAsync(31_000));
      expect(await screen.findByText('ddddddd')).toBeInTheDocument();
      const ask = screen.getByRole('alertdialog');
      expect(within(ask).queryByText('another')).not.toBeInTheDocument();
      fireEvent.click(within(ask).getByRole('button', { name: 'Deploy' }));
      await act(async () => jest.advanceTimersByTimeAsync(10));
      expect(sent.map(x => x.body)).toEqual([{ sha: NEW }]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps what it knew when a reading fails, and goes on looking, more slowly after a quarter of an hour', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'setImmediate', 'nextTick'] });
    try {
      let now: object | number = { ...STATE, same: true, live: false };
      await show(() => now);
      await screen.findByText(/is being deployed/);
      now = 502;
      await act(async () => jest.advanceTimersByTimeAsync(31_000));
      expect(await screen.findByText(/GitHub answered 500/)).toBeInTheDocument();
      expect(screen.getByText('aaaaaaa')).toBeInTheDocument();
      now = { ...STATE, same: true, live: false };
      await act(async () => jest.advanceTimersByTimeAsync(31_000));
      expect(screen.queryByText(/GitHub answered 500/)).not.toBeInTheDocument();
      for (let i = 0; i < 40; i++) await act(async () => jest.advanceTimersByTimeAsync(30_000));
      const before = reads;
      for (let i = 0; i < 20; i++) await act(async () => jest.advanceTimersByTimeAsync(30_000));
      expect(reads - before).toBe(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('speaks Spanish', async () => {
    await show(STATE, { lang: 'es' });
    expect(await screen.findByRole('button', { name: 'Desplegar en desarrollo' })).toBeEnabled();
  });
});
