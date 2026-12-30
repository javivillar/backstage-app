import type { Entity } from '@backstage/catalog-model';
import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { EntityProvider } from '@backstage/plugin-catalog-react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { screen } from '@testing-library/react';
import { isSbomAvailable } from '../annotations';
import { EntityQualityConsoleContent } from './EntityQualityConsole';
import { EntitySbomContent } from './EntitySbom';
import { EntitySbomConsoleContent } from './EntitySbomConsole';

jest.setTimeout(30_000);
const REF = 'harbor.x/app-inventory/web@sha256:1234567';
const entity: Entity = { apiVersion: 'backstage.io/v1alpha1', kind: 'Component', metadata: { name: 'inventory-oneke', annotations: { 'refresquito.io/delivery': 'managed-namespace' } }, spec: { type: 'x' } };
const show = async (el: JSX.Element, images: object, sbom: object = {}) => {
  const fetchFake = async (url: RequestInfo | URL) => {
    const u = String(url);
    if (u.startsWith('http://b/managed-namespaces/images?entity=component%3Adefault%2Finventory-oneke')) return new Response(JSON.stringify(images));
    if (u.includes('/sbom/image?')) return new Response(JSON.stringify({ image: REF, ...sbom }));
    return new Response(JSON.stringify({ configured: false, scan: null }));
  };
  await renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/${id}` }], [fetchApiRef, { fetch: fetchFake as typeof fetch }]]}>
      <EntityProvider entity={entity}>{el}</EntityProvider>
    </TestApiProvider>,
  );
};
const spdx = { format: 'SPDX', specVersion: '2.3', total: 1, ecosystems: { apk: 1 }, licenses: { MIT: 1 }, frameworks: [], components: [{ name: 'musl', version: '1.2.5', ecosystem: 'apk', licenses: ['MIT'] }] };

describe('the SBOM of a managed namespace', () => {
  it('has its tab though the catalog says no image', () => {
    expect(isSbomAvailable(entity)).toBe(true);
    expect(isSbomAvailable({ ...entity, metadata: { name: 'x' } })).toBe(false);
  });
  it.each([['the console', <EntitySbomConsoleContent key="c" />], ['the classic page', <EntitySbomContent key="e" />]])('shows in %s what its namespace runs', async (_where, el) => {
    await show(el, { available: true, images: [REF] }, { summary: spdx });
    expect(await screen.findByText('musl')).toBeInTheDocument();
    expect(screen.getAllByText(/SPDX 2\.3/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('CycloneDX');
  });
  it.each([
    ['nothing is deployed', { available: true, images: [] }, /Nothing is deployed/],
    ['its namespace cannot be read', { available: false, images: [], reason: 'workloads (403)' }, /workloads \(403\)/],
  ])('says that %s', async (_what, images, text) => {
    await show(<EntitySbomConsoleContent />, images);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
  it('says who makes the one that is missing', async () => {
    await show(<EntitySbomConsoleContent />, { available: true, images: [REF] }, { summary: null });
    expect(await screen.findByText(/Harbor makes it when the image is pushed/)).toBeInTheDocument();
  });
  it('says in Quality that the tests are of its team', async () => {
    await show(<EntityQualityConsoleContent />, {});
    expect(await screen.findByText(/Its tests run in the repository of its team/)).toBeInTheDocument();
  });
});
