import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { I18nProvider } from '../../i18n';
import type { ImageState, ImageVersion, PaasView, ProjectImages, RequestState } from '../../paas';
import { asked, form, running, stage, view } from './fixture';
import { PaasFormPage } from './PaasFormPage';
import { PaasImagesPage } from './PaasImagesPage';
import { PaasPage } from './PaasPage';
import { PaasStatePage } from './PaasStatePage';

jest.setTimeout(30_000);
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
let answers: { view: PaasView; state?: RequestState; may: boolean; sbom: (ref: string) => Response; send: () => Response };
const version = (n: string, state: ImageState): ImageVersion => ({ digest: `sha256:${n}`, tags: [`1.${n}`], pushed: '2026-12-30T08:00:00Z', size: 60e6, state, sbom: true, critical: state === 'critical' ? 1 : 0, high: 0, medium: 0 });
let images: ProjectImages;
let repository: () => Response;
let sent: Array<{ method: string; url: string; body: any }>;
const fetchFake = async (url: RequestInfo | URL, init?: RequestInit) => {
  const u = String(url).replace('http://b/', '');
  if (init?.method && init.method !== 'GET') {
    sent.push({ method: init.method, url: u, body: JSON.parse(String(init.body)) });
    return answers.send();
  }
  if (u.startsWith('sbom/image?')) return answers.sbom(decodeURIComponent(u.split('ref=')[1]));
  if (u.startsWith('managed-namespaces/pulls')) return json({ pulls: answers.state?.pull ? [answers.state.pull] : [] });
  if (u.startsWith('managed-namespaces/repository?')) return repository();
  if (u.endsWith('/state')) return answers.state ? json(answers.state) : json({ error: 'Nobody has asked for nothing.' }, 404);
  if (u.endsWith('/app/inventory/images')) return json(images);
  if (u === 'sbom/images') return json({ images: [{ name: 'postgres', project: 'common', repository: 'common/postgres', tags: ['18', '17'].map((tag, i) => ({ tag, pull: `harbor.x/common/postgres:${tag}`, summary: 'Database', audience: 'apps', state: i ? 'retired' : 'approved', inHarbor: true })) }] });
  if (u === 'managed-namespaces/app/inventory') return json({ form, may: answers.may, url: 'https://github.com/o/r/blob/main/apps/inventory.yaml', version: 'v1' });
  if (u === 'managed-namespaces/') return json(answers.view);
  return json({}, 404);
};
beforeEach(() => {
  images = { available: true, url: 'https://harbor.nato.example/harbor/projects/7/repositories', repositories: [{ name: 'web', more: false, versions: [version('2', 'ready'), version('1', 'ready'), version('0', 'critical')] }] };
  sent = [];
  repository = () => json({ checked: true, stages: { dev: 'ok', pro: 'ok' }, others: [] });
  answers = { view: view(), may: true, sbom: () => json({ image: 'x', summary: { components: 1 } }), send: () => json({ pull: { number: 7 }, name: 'inventory' }) };
});
const show = async (path: string, lang: 'en' | 'es' = 'en') => {
  await renderInTestApp(
    <TestApiProvider apis={[[discoveryApiRef, { getBaseUrl: async (p: string) => `http://b/${p}` }], [fetchApiRef, { fetch: fetchFake as typeof fetch }]]}>
      <I18nProvider forced={lang}>
        <Routes>
          <Route path="/console/paas" element={<PaasPage />} />
          <Route path="/console/paas/new" element={<PaasFormPage />} />
          <Route path="/console/paas/app/:name" element={<PaasStatePage />} />
          <Route path="/console/paas/app/:name/images" element={<PaasImagesPage />} />
          <Route path="/console/paas/app/:name/change" element={<PaasFormPage />} />
        </Routes>
      </I18nProvider>
    </TestApiProvider>,
    { routeEntries: [path] },
  );
};
/** no text of these pages is a key without its text */
const noKeys = () => expect(document.body.textContent).not.toMatch(/paas\.[a-z]/);
const kpi = (label: string) => screen.getAllByText(label)[0].parentElement!;
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** sends the form: inside act, or the effects of the page it goes to wait for the end of findBy */
const sendWith = (name: string) =>
  act(async () => {
    press(name);
    await new Promise(r => setTimeout(r, 0));
  });

describe('Platform as a Service', () => {
  it('shows who uses it and its figures', async () => {
    await show('/console/paas');
    const row = (await screen.findByRole('link', { name: 'Inventory' })).closest('tr')!;
    expect(await within(row).findByText('healthy')).toBeInTheDocument();
    await waitFor(() => expect(kpi('Images with SBOM')).toHaveTextContent('2 of 2'));
    expect(kpi('Networks closed')).toHaveTextContent('4 of 4');
    expect(within(screen.getByRole('link', { name: 'Document converter' }).closest('tr')!).getByText('quota at 95 %')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: 'Visits' }).closest('tr')!).getAllByText('nothing deployed')).toHaveLength(2);
    noKeys();
  });

  it('says that an image has no SBOM, and does not call missing one that it could not ask about', async () => {
    answers.sbom = ref => (ref.includes('job') ? json({ image: ref, summary: null }) : json({ error: 'x' }, 403));
    await show('/console/paas');
    expect(await screen.findByText('1 without SBOM')).toBeInTheDocument();
    expect(kpi('Images with SBOM')).toHaveTextContent('0 of 1');
    expect(kpi('Images with SBOM')).toHaveTextContent('1 could not be read');
  });

  it('shows no figure and no "healthy" when the cluster cannot be read', async () => {
    const blind = { exists: undefined, closed: undefined, workloads: undefined, quota: undefined, images: undefined };
    answers.view = view({ apps: [{ name: 'x', title: 'Xapp', stages: [stage('x', 'dev', blind)] }], warnings: ['namespaces (403)'] });
    await show('/console/paas');
    expect(await screen.findByText(/namespaces \(403\)/)).toBeInTheDocument();
    expect(kpi('Networks closed')).toHaveTextContent('—');
    expect(kpi('Quota over 90 %')).toHaveTextContent('—');
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
  });

  it('is in Spanish too', async () => {
    await show('/console/paas', 'es');
    expect(await screen.findByText('Quién lo usa')).toBeInTheDocument();
    noKeys();
  });
});

describe('the form', () => {
  const pick = (label: string, option: string) => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: new RegExp(label) }));
    fireEvent.click(screen.getByRole('option', { name: option }));
  };
  const toReview = async () => {
    await show('/console/paas/new');
    await screen.findByRole('textbox', { name: /^Name/ });
    type(/^Name/, 'inventory');
    type(/^Title/, 'Inventory');
    type(/^Description/, 'Stock and orders');
    pick('Business service', 'Logistics');
    noKeys();
    press('Next');
    type(/^Repository/, 'https://gitlab.nato.example/apps/inventory');
    fireEvent.click(screen.getByRole('checkbox', { name: /^pro/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^M/ }));
    noKeys();
    press('Next');
    noKeys();
    press('Next');
    noKeys();
    press('Next');
    fireEvent.click(screen.getByRole('radio', { name: /^Standard/ }));
    noKeys();
    press('Next');
    noKeys();
  };

  it('warns of a stage that the repository does not have, and still sends it', async () => {
    repository = () => json({ checked: true, stages: { dev: 'ok', pro: 'missing' }, others: ['pre'] });
    await toReview();
    expect(await screen.findByText(/The repository does not have deploy\/pro\./)).toHaveTextContent('It does have deploy/dev, deploy/pre.');
    answers.state = asked;
    await sendWith('Ask for it');
    expect(sent).toHaveLength(1);
  });

  it('says that the repository has the folders, or that it could not be looked at', async () => {
    await toReview();
    expect(await screen.findByText('The repository has deploy/dev, deploy/pro.')).toBeInTheDocument();
    repository = () => json({ error: 'x' }, 502);
    press('Change: Repository');
    type(/^Repository/, 'https://gitlab.nato.example/apps/other');
    expect(screen.getByText('Looking at the repository…')).toBeInTheDocument();
    expect(await screen.findByText(/could not be looked at now/)).toBeInTheDocument();
    noKeys();
  });

  it('asks for one and goes to its state', async () => {
    await toReview();
    answers.state = asked;
    await sendWith('Ask for it');
    expect(await screen.findByText('Asked for. It is created when the platform team approves it.')).toBeInTheDocument();
    expect(sent).toEqual([{ method: 'POST', url: 'managed-namespaces/', body: { ...form } }]);
  });

  it('goes back to the step of what the backend refuses, and says it by its field', async () => {
    answers.send = () => json({ error: 'inventory already exists', fields: { name: 'inventory already exists' } }, 409);
    await toReview();
    await sendWith('Ask for it');
    expect(await screen.findByRole('textbox', { name: /^Name/ })).toBeInvalid();
    type(/^Name/, 'inventory2');
    expect(screen.getByRole('textbox', { name: /^Name/ })).toBeValid();
  });

  it('does not go on with something missing', async () => {
    await show('/console/paas/new');
    await screen.findByRole('textbox', { name: /^Name/ });
    press('Next');
    expect(screen.getByRole('textbox', { name: /^Name/ })).toBeInvalid();
    expect(screen.queryByRole('textbox', { name: /^Repository/ })).not.toBeInTheDocument();
  });

  it.each([
    ['who is in no team', { teams: [] }, /in no team/],
    ['a portal with no repository host', { hosts: [] }, /paas.repositoryHosts/],
    ['a portal with no cluster', { available: false, reason: 'no cluster' }, /no cluster/],
  ])('says why there is no form for %s', async (_who, over, text) => {
    answers.view = view(over);
    await show('/console/paas/new');
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  });

  it('changes one: the name and the stages it has stay', async () => {
    await show('/console/paas/app/inventory/change');
    expect(await screen.findByRole('textbox', { name: /^Name/ })).toBeDisabled();
    press('Next');
    expect(screen.getByRole('checkbox', { name: /^dev/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /^pre/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('radio', { name: /^L/ }));
    for (let i = 0; i < 4; i++) press('Next');
    answers.state = running;
    await sendWith('Ask for the change');
    await screen.findByText('It is running.');
    expect(sent).toEqual([{ method: 'PUT', url: 'managed-namespaces/app/inventory', body: { ...form, size: 'L', version: 'v1' } }]);
  });

  it('is not for who does not own it', async () => {
    answers.may = false;
    await show('/console/paas/app/inventory/change');
    expect(await screen.findByText(/Only the team logistics-team/)).toBeInTheDocument();
  });
});

describe('the state of one', () => {
  it('waits for the approval', async () => {
    answers.state = asked;
    await show('/console/paas/app/inventory');
    expect(await screen.findByText('Asked for. It is created when the platform team approves it.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the pull request' })).toHaveAttribute('href', 'https://github.com/o/r/pull/7');
    expect(screen.queryByRole('link', { name: 'Ask for a change' })).not.toBeInTheDocument();
    noKeys();
  });
  it('runs: its stages, and the change for its team', async () => {
    answers.state = running;
    await show('/console/paas/app/inventory', 'es');
    expect(await screen.findByText('nato-cistest-inventory-dev-oneke')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Pedir un cambio' })).toHaveAttribute('href', '/console/paas/app/inventory/change');
    expect(screen.getByRole('link', { name: 'Abrir la aplicación' })).toHaveAttribute('href', '/console/entity/default/component/inventory-oneke');
    noKeys();
  });
  it('says that there is none with that name', async () => {
    await show('/console/paas/app/nothing');
    expect(await screen.findByText('There is nothing with that name')).toBeInTheDocument();
  });
});

describe('the images of a managed namespace', () => {
  const PAGE = '/console/paas/app/inventory/images';
  const withStages = (dev: string, pro: string) => {
    const at = (s: 'dev' | 'pro', n: string) => stage('inventory', s, { images: [`harbor.nato.example/app-inventory/web@sha256:${n}`] });
    answers.state = { ...running, app: { ...running.app!, stages: [at('dev', dev), at('pro', pro)] } };
  };

  it('takes what dev runs to pro: the file, the lines and what changes', async () => {
    withStages('2', '1');
    const writeText = jest.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await show(PAGE);
    fireEvent.click(await screen.findByRole('button', { name: 'Take 1.2 to pro' }));
    expect(await screen.findByText('pro goes from 1.1 to 1.2.')).toBeInTheDocument();
    expect(screen.getByText('deploy/pro/values.yaml')).toBeInTheDocument();
    await act(async () => press('Copy these lines'));
    expect(writeText).toHaveBeenCalledWith('web:\n  image: harbor.nato.example/app-inventory/web@sha256:2');
    expect(screen.getByText('Copied')).toBeInTheDocument();
    expect(sent).toEqual([]);
    noKeys();
  });

  it('gives nothing to copy of a blocked version, and says why', async () => {
    withStages('2', '1');
    await show(PAGE);
    fireEvent.click(await screen.findByRole('button', { name: 'See why: 1.0' }));
    expect(screen.getByText(/Harbor does not let it be pulled/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
    noKeys();
  });

  it('shows what runs also when Harbor cannot be read, and why', async () => {
    withStages('2', '1');
    images = { available: false, reason: 'Harbor answered 500', repositories: [] };
    await show(PAGE);
    expect(await screen.findByText('Harbor answered 500')).toBeInTheDocument();
    expect(screen.getAllByText(/^sha256:/)).toHaveLength(2);
    expect(screen.queryByText('There are no images yet')).toBeNull();
    noKeys();
  });

  it('says how to push the first one, and how to use one of the platform that is not retired', async () => {
    withStages('2', '1');
    images = { available: true, repositories: [] };
    await show(PAGE, 'es');
    expect(await screen.findByText(/docker push harbor.nato.example\/app-inventory\/web:1.0.0/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Imágenes de la plataforma' }));
    expect(await screen.findByText('FROM harbor.x/common/postgres:18')).toBeInTheDocument();
    expect(screen.queryByText('postgres:17')).toBeNull();
    noKeys();
  });
});
