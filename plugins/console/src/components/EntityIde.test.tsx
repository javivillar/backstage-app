import type { Entity } from '@backstage/catalog-model';
import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { catalogApiRef, EntityProvider } from '@backstage/plugin-catalog-react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { collectTabs, groupTabs } from './ConsoleEntityLayout';
import { EntityIdeContent } from './EntityIde';

/** As the catalogue has it: the annotation refresquito.io/application is in its instances (pets-dev-oneke), not here. */
const pets: Entity = {
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'pets', namespace: 'default', annotations: { 'github.com/project-slug': 'a/pets' } },
  spec: { type: 'business-application' },
};
const che = { metadata: { name: 'che-oneke', namespace: 'default', annotations: { 'refresquito.io/url': 'https://ide.x' } } };
const GITHUB: Record<string, unknown> = {
  '/repos/a/pets': { default_branch: 'main' },
  '/repos/a/pets/branches?per_page=100': [{ name: 'fix/weight' }],   // main is not among the first hundred
  '/repos/a/pets/contents/devfile.yaml?ref=main': { name: 'devfile.yaml' },
};

async function show(services: unknown[] = [che], github: Record<string, unknown> | number = GITHUB) {
  const fetch = async (url: string) => {
    if (typeof github === 'number') return { ok: false, status: github, json: async () => ({}) };
    const path = url.replace('http://proxy/github', '');
    return path in github ? { ok: true, status: 200, json: async () => github[path] } : { ok: false, status: 404, json: async () => ({}) };
  };
  await renderInTestApp(
    <TestApiProvider
      apis={[
        [catalogApiRef, { getEntities: async () => ({ items: services }) } as never],
        [discoveryApiRef, { getBaseUrl: async (n: string) => `http://${n}` }],
        [fetchApiRef, { fetch } as never],
      ]}
    >
      <EntityProvider entity={pets}>
        <EntityIdeContent />
      </EntityProvider>
    </TestApiProvider>,
  );
}
const button = () => screen.findByRole('link', { name: /Open IDE/ });

describe('the tab IDE', () => {
  it('has the card that deploys this application to dev', async () => {
    const version = { sha: 'a'.repeat(40), title: 'The first one' };
    const state = { stage: true, canWrite: true, readOnly: false, merges: true, environments: ['*'], dev: version, main: version, same: true, blockers: [], database: false, commits: [] };
    await show([che], { ...GITHUB, 'http://deploy-dev/pets': state });
    expect(await screen.findByText('Deploy to development')).toBeInTheDocument();
    expect(screen.getByText('Development already has the last version.')).toBeInTheDocument();
  });

  it('opens the default branch in another window, also when it is not among the first hundred', async () => {
    await show();
    await waitFor(async () => expect(await button()).toHaveAttribute('href', 'https://ide.x/#https://github.com/a/pets/tree/main'));
    const b = await button();
    expect(b).toHaveAttribute('target', '_blank');
    expect(b.getAttribute('rel')).toMatch(/noopener/);
    expect(b.getAttribute('rel')).toMatch(/noreferrer/);
    expect(screen.getByRole('option', { name: 'main' })).toBeInTheDocument();
    expect(screen.queryByText(/generic tools/)).not.toBeInTheDocument();
  });

  it('opens the branch chosen, and says when it has no devfile.yaml', async () => {
    await show();
    await screen.findByRole('option', { name: 'fix/weight' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'fix/weight' } });
    expect(await button()).toHaveAttribute('href', 'https://ide.x/#https://github.com/a/pets/tree/fix/weight');
    expect(await screen.findByText(/generic tools/)).toBeInTheDocument();
  });

  it('works when GitHub does not answer, and does not say that the devfile is missing', async () => {
    await show([che], 502);
    expect(await screen.findByText(/branches could not be read/)).toBeInTheDocument();
    expect(await button()).toHaveAttribute('href', 'https://ide.x/#https://github.com/a/pets');
    expect(screen.queryByText(/generic tools/)).not.toBeInTheDocument();
  });

  it('has no button in a cluster without the service', async () => {
    await show([]);
    expect(await screen.findByText('This cluster has no IDE service')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open IDE/ })).not.toBeInTheDocument();
  });

  it('says who may use it, what GitHub asks and what is not kept', async () => {
    await show();
    await button();
    expect(screen.getByText(/ide-users/)).toBeInTheDocument();
    expect(screen.getByText(/GitHub asks/)).toBeInTheDocument();
    expect(screen.getByText(/no backup/)).toBeInTheDocument();
  });

  it('is a tab of the group Build', () => {
    const Route = (_: { path: string; title: string }) => null;
    const { groups } = groupTabs(collectTabs(<Route path="/ide" title="IDE" />));
    expect(groups.map(g => g.label)).toEqual(['Build']);
  });
});
