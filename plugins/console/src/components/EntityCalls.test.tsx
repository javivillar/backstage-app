import { configApiRef, discoveryApiRef, fetchApiRef, identityApiRef } from '@backstage/core-plugin-api';
import { EntityProvider } from '@backstage/plugin-catalog-react';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { screen } from '@testing-library/react';
import { TAB_GROUPS } from './ConsoleEntityLayout';
import { callsUrl, EntityCallsContent, GRAFANA_CALLS, hasCalls } from './EntityCalls';
import { GRAFANA_URL } from './EntityGrafana';

const component = (annotations: Record<string, string>) => ({
  apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name: 'compliance-dev-oneke', annotations },
});
const traced = component({
  [GRAFANA_URL]: 'http://g/', [GRAFANA_CALLS]: 'platform-calls', 'refresquito.io/application': 'compliance', 'refresquito.io/stage': 'dev',
});

const render = (groups: string[], allowed = false) =>
  renderInTestApp(
    <TestApiProvider
      apis={[
        [configApiRef, new MockConfigApi({ console: { enabled: true } })],
        [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/api/${id}` }],
        [fetchApiRef, { fetch: async () => new Response(JSON.stringify({ allowed }), { status: 200, headers: { 'content-type': 'application/json' } }) }],
        [identityApiRef, { getBackstageIdentity: async () => ({ type: 'user', userEntityRef: 'user:default/ana', ownershipEntityRefs: groups }) } as any],
      ]}
    >
      <EntityProvider entity={traced as any}><EntityCallsContent /></EntityProvider>
    </TestApiProvider>,
  );

describe('callsUrl', () => {
  it('asks for the calls of this deployment, and the frame survives a click inside it', () => {
    const u = callsUrl('http://g/', 'platform-calls', { range: '1h', app: 'compliance', stage: 'dev', theme: 'dark', kiosk: true });
    const kiosk = 'kiosk&_dash.hideTimePicker&_dash.hideVariables&_dash.hideLinks';
    expect(u.startsWith(`http://g/d/platform-calls?${kiosk}&`)).toBe(true);
    const q = new URLSearchParams(u.split('?')[1]);
    expect(q.get('var-app')).toBe('compliance');
    expect(q.get('var-stage')).toBe('dev');
    expect(q.get('var-frame')).toBe(`${kiosk}&theme=dark`);
  });
  it('is the whole Grafana in the link', () => {
    expect(callsUrl('http://g', 'platform-calls', { range: '6h', app: 'compliance', stage: 'pro' })).toBe(
      'http://g/d/platform-calls?from=now-6h&to=now&var-app=compliance&var-stage=pro',
    );
  });
});

describe('the tab Calls', () => {
  it('is only on a deployment that sends its traces, after Performance', () => {
    expect(hasCalls(traced as any)).toBe(true);
    expect(hasCalls(component({ [GRAFANA_URL]: 'http://g' }) as any)).toBe(false);
    const operate = TAB_GROUPS.find(g => g.label === 'Operate')!.paths;
    expect(operate.indexOf('/calls')).toBe(operate.indexOf('/performance') + 1);
  });
  it.each(['group:default/grafana-platform-viewers', 'group:default/grafana-platform-editors'])('shows the dashboard to %s', async group => {
    await render([group]);
    expect(await screen.findByTitle('compliance-dev-oneke calls')).toHaveAttribute('src', expect.stringContaining('var-app=compliance'));
  });
  it('shows it to a group that may act in the console', async () => {
    await render([], true);
    expect(await screen.findByTitle('compliance-dev-oneke calls')).toBeInTheDocument();
    // Grafana may still refuse them: the page says whom to ask
    expect(screen.getByText(/no permission.*grafana-platform-viewers/)).toBeInTheDocument();
  });
  it('says whom to ask, without a frame, to anybody else', async () => {
    await render(['group:default/grafana-compliance-viewers']);
    expect(await screen.findByText(/grafana-platform-viewers/)).toBeInTheDocument();
    expect(screen.queryByTitle('compliance-dev-oneke calls')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open in Grafana' })).not.toBeInTheDocument();
  });
});
