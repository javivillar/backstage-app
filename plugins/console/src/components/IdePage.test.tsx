import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider, type Lang } from '../i18n';
import { IdePage } from './IdePage';

const component = (name: string, type: string, slug?: string, title?: string) => ({
  kind: 'Component',
  metadata: { name, title, namespace: 'default', annotations: slug ? { 'github.com/project-slug': slug } : {} },
  spec: { type },
});
const che = { kind: 'Component', metadata: { name: 'che-oneke', namespace: 'default', annotations: { 'refresquito.io/url': 'https://ide.x/' } }, spec: { type: 'development-service' } };
const APPS = [
  component('shop', 'business-application', 'a/shop', 'Web shop'),
  component('pets-dev-oneke', 'application-instance', 'a/pets'),
  component('pets', 'business-application', 'a/pets', 'Pets'),
  component('iam-oneke', 'platform-service', 'a/iam'),
];
const calls: string[] = [];

async function show({ items = [che, ...APPS] as unknown[], lang = 'en' as Lang, fails = false, github = 200 } = {}) {
  calls.length = 0;
  const fetch = async (url: string) => {
    calls.push(url.replace('http://proxy/github', ''));
    if (github !== 200) return { ok: false, status: github, json: async () => ({}) };
    if (url.includes('/branches')) return { ok: true, status: 200, json: async () => [{ name: 'fix/weight' }, { name: 'main' }] };
    return { ok: url.includes('a/pets/'), status: url.includes('a/pets/') ? 200 : 404, json: async () => ({}) };
  };
  await renderInTestApp(
    <TestApiProvider
      apis={[
        [catalogApiRef, { getEntities: async () => { if (fails) throw new Error('catalogue down'); return { items }; } } as never],
        [discoveryApiRef, { getBaseUrl: async (n: string) => `http://${n}` }],
        [fetchApiRef, { fetch } as never],
      ]}
    >
      <I18nProvider forced={lang}>
        <IdePage />
      </I18nProvider>
    </TestApiProvider>,
  );
}
const row = async (name: string) => within((await screen.findByText(name)).closest('li')!);

describe('the page IDE', () => {
  it('opens a blank space with each kind of tools, in another window', async () => {
    await show();
    const links = await screen.findAllByRole('link', { name: /^Open in blank/ });
    expect(links.map(l => l.getAttribute('href'))).toEqual(
      ['python', 'java', 'node', 'basic'].map(k => `https://ide.x/#https://ide.x/dashboard/devfile-registry/spaces/${k}.yaml`),
    );
    links.forEach(l => {
      expect(l).toHaveAttribute('target', '_blank');
      expect(l.getAttribute('rel')).toMatch(/noopener/);
    });
    expect(links[1]).toHaveAccessibleName(/Java and Spring/);
  });

  it('lists each repository of a business application once, by name', async () => {
    await show();
    await screen.findByText('Pets');
    expect(screen.getAllByRole('link', { name: /^Open IDE/ }).map(l => l.getAttribute('href'))).toEqual(['https://ide.x/#https://github.com/a/pets', 'https://ide.x/#https://github.com/a/shop']);
    expect(screen.queryByText('iam-oneke')).not.toBeInTheDocument();
    expect(screen.queryByText('pets-dev-oneke')).not.toBeInTheDocument();
  });

  it('reads the branches only when they are asked for, and opens the one chosen', async () => {
    await show();
    const pets = await row('Pets');
    expect(calls.filter(c => c.includes('/branches'))).toEqual([]);
    fireEvent.focus(pets.getByRole('combobox'));
    await pets.findByRole('option', { name: 'fix/weight' });
    expect(calls.filter(c => c.includes('/branches'))).toHaveLength(1);
    fireEvent.change(pets.getByRole('combobox'), { target: { value: 'fix/weight' } });
    expect(pets.getByRole('link', { name: /^Open IDE/ })).toHaveAttribute('href', 'https://ide.x/#https://github.com/a/pets/tree/fix/weight');
  });

  it('says which applications bring their own tools', async () => {
    await show();
    expect(await (await row('Pets')).findByText('Its own tools')).toBeInTheDocument();
    expect(await (await row('Web shop')).findByText('Basic tools')).toBeInTheDocument();
  });

  it('works without GitHub', async () => {
    await show({ github: 502 });
    const pets = await row('Pets');
    fireEvent.focus(pets.getByRole('combobox'));
    expect(await pets.findByText(/branches could not be read/)).toBeInTheDocument();
    expect(pets.queryByText('Basic tools')).not.toBeInTheDocument();
    expect(pets.getByRole('link', { name: /^Open IDE/ })).toHaveAttribute('href', 'https://ide.x/#https://github.com/a/pets');
  });

  it('finds an application by its name or its repository', async () => {
    await show();
    await screen.findByText('Pets');
    const search = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(search, { target: { value: 'WEB' } });
    expect(screen.queryByText('Pets')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'a/pets' } });
    expect(screen.getByText('Pets')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'nothing' } });
    expect(screen.getByText('No application with that name')).toBeInTheDocument();
  });

  it('shows ten at first, and the rest when they are asked for', async () => {
    const many = Array.from({ length: 12 }, (_, i) => component(`app${i}`, 'business-application', `a/app${i}`));
    await show({ items: [che, ...many] });
    fireEvent.click(await screen.findByRole('button', { name: 'Show all (12)' }));
    expect(screen.getAllByRole('link', { name: /^Open IDE/ })).toHaveLength(12);
  });

  it('leads to the spaces of the person', async () => {
    await show();
    expect(await screen.findByRole('link', { name: /My spaces/ })).toHaveAttribute('href', 'https://ide.x/dashboard/#/workspaces');
  });

  it('has blank spaces also when there is no application', async () => {
    await show({ items: [che] });
    expect(await screen.findAllByRole('link', { name: /^Open in blank/ })).toHaveLength(4);
    expect(screen.getByText('There are no applications with a repository yet')).toBeInTheDocument();
  });

  it('opens nothing in a cluster without the service', async () => {
    await show({ items: APPS });
    expect(await screen.findByText('This cluster has no IDE service')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Open/ })).not.toBeInTheDocument();
  });

  it('says when the catalogue cannot be read', async () => {
    await show({ fails: true });
    expect(await screen.findByText('catalogue down')).toBeInTheDocument();
  });

  it('is in Spanish too', async () => {
    await show({ lang: 'es' });
    expect(await screen.findByText('Empezar en blanco')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Sus herramientas')).toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/ide\.[a-z]/);
  });
});
