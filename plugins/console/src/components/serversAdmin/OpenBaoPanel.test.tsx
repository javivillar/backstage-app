import { renderInTestApp } from '@backstage/test-utils';
import { screen } from '@testing-library/react';
import { SERVERS_ADMIN } from '../../messages/serversAdmin';
import type { BaoState } from '../../zone';
import { OpenBaoPanel } from './OpenBaoPanel';

const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const open: BaoState = { state: 'open', at: at(0), since: at(-3), lastCopy: at(-0.5), certEnd: at(20), bootstrapEnd: at(60), policies: { differ: [], other: [] } };
const show = (state?: BaoState) => renderInTestApp(<OpenBaoPanel state={state} />);
afterEach(() => {
  // it is only shown: no state has a button or a field
  if (screen.queryByRole('button') || screen.queryByRole('textbox')) throw new Error('OpenBao is only shown');
});

describe('the OpenBao of a core server', () => {
  it('open', async () => {
    await show(open);
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText(/in 60 days/)).toBeInTheDocument();
    expect(screen.getByText('As the image writes them')).toBeInTheDocument();
    expect(screen.queryByText(/operator unseal/)).toBeNull();
  });
  it('sealed: what stops, what goes on and what the key holders do', async () => {
    await show({ state: 'sealed', at: at(0), since: at(-1), lastCopy: at(-2) });
    expect(screen.getByText('Sealed')).toBeInTheDocument();
    expect(screen.getByText(/New secrets/)).toBeInTheDocument();
    expect(screen.getByText(/already have goes on/)).toBeInTheDocument();
    expect(screen.getByText(/bao operator unseal/)).toBeInTheDocument();
    expect(screen.getByText('Old')).toBeInTheDocument();           // a copy of two days ago
  });
  it('not initialised', async () => {
    await show({ state: 'uninitialized', at: at(0) });
    expect(screen.getByText('Not initialised')).toBeInTheDocument();
    expect(screen.getByText(/bao operator init/)).toBeInTheDocument();
  });
  it('silent is not sealed', async () => {
    await show({ state: 'silent', at: at(0), since: at(-1) });
    expect(screen.getByText('Does not answer')).toBeInTheDocument();
    expect(screen.queryByText(/operator unseal/)).toBeNull();
  });
  it('says what it may not see yet', async () => {
    await show({ state: 'open', at: at(0), unknown: 'the credential of this server may not see it yet: run core-secrets' });
    expect(screen.getAllByText(/Not known: .*run core-secrets/).length).toBeGreaterThan(0);
    expect(screen.queryByText('As the image writes them')).toBeNull();
    expect(screen.queryByText(/None works/)).toBeNull();
  });
  it('a credential that ended, and policies that somebody touched', async () => {
    await show({ ...open, bootstrapEnd: undefined, policies: { differ: ['eso'], other: ['by-hand'] } });
    expect(screen.getByText(/None works/)).toBeInTheDocument();
    expect(screen.getByText(/eso/)).toBeInTheDocument();
    expect(screen.getByText(/by-hand/)).toBeInTheDocument();
    expect(screen.queryByText('As the image writes them')).toBeNull();
  });
  it('the names of other policies stay in their cluster', async () => {
    await show({ ...open, policies: undefined });
    expect(screen.getByText(/only in the portal of that cluster/)).toBeInTheDocument();
    expect(screen.queryByText('As the image writes them')).toBeNull();
  });
  it('an old report is not believed', async () => {
    await show({ ...open, at: at(-1) });
    expect(screen.queryByText('Open')).toBeNull();
    expect(screen.getByText(/Unknown: the server does not report/)).toBeInTheDocument();
  });
  it('no report', async () => {
    await show();
    expect(screen.getByText(/older than 0\.1\.9/)).toBeInTheDocument();
  });
  it('every text is in both languages', () => {
    const mine = Object.entries(SERVERS_ADMIN).filter(([k]) => /^sad\.(ca|bao)\./.test(k));
    expect(mine.length).toBeGreaterThan(30);
    for (const [k, v] of mine) {
      expect([k, !!v.en && !!v.es]).toEqual([k, true]);
      expect([k, (v.en.match(/\{\w+\}/g) ?? []).sort()]).toEqual([k, (v.es.match(/\{\w+\}/g) ?? []).sort()]);
    }
  });
});
