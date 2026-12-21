import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { I18nProvider, MESSAGES, translate } from '../../i18n';
import { buildServices } from '../../services';
import { SearchBox } from './SearchBox';

const services = buildServices({ pages: [], apps: [], links: [], canOpen: () => true, t: k => translate('en', k), has: k => k in MESSAGES });
const Where = () => <output>{useLocation().pathname}</output>;
const show = (getEntities: () => Promise<{ items: any[] }>, vms: () => Response = () => new Response('{}', { status: 503 })) =>
  renderInTestApp(
    <TestApiProvider apis={[[catalogApiRef, { getEntities }], [discoveryApiRef, { getBaseUrl: async (id: string) => `http://b/${id}` }], [fetchApiRef, { fetch: async () => vms() }]]}>
      <I18nProvider forced="en">
        <SearchBox services={services} recents={[services[0]]} canOpen={() => true} embedded={false} />
        <input aria-label="other" />
        <Where />
      </I18nProvider>
    </TestApiProvider>,
  );
const box = () => screen.getByRole('combobox', { name: 'Search the console' });
const type = async (value: string) => {
  await act(async () => box().focus());
  fireEvent.change(box(), { target: { value } });
};

describe('the search box', () => {
  it('opens with / and Alt+S, but / inside a field is only a character', async () => {
    await show(async () => ({ items: [] }));
    const other = screen.getByLabelText('other');
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(other).toHaveFocus();
    await act(async () => { fireEvent.keyDown(other, { key: 'ß', code: 'KeyS', altKey: true }); });
    expect(box()).toHaveFocus();
    box().blur();
    await act(async () => { fireEvent.keyDown(document.body, { key: '/' }); });
    expect(box()).toHaveFocus();
    // empty: what was visited last, and the actions
    expect(screen.getByText('Visited recently')).toBeInTheDocument();
    expect(screen.getByText('Actions')).toBeInTheDocument();
  });

  it('goes to the result chosen with the arrows', async () => {
    await show(async () => ({ items: [] }));
    await type('network');
    const first = screen.getAllByRole('option')[0];
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box(), { key: 'ArrowUp' });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('status', { hidden: true })).toHaveTextContent(/^\/console\//));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('finds applications and machines, and says which source does not answer', async () => {
    const pet = { kind: 'Component', metadata: { name: 'petstore', annotations: { 'refresquito.io/application': 'petstore' } } };
    const { unmount } = await show(async () => ({ items: [pet] }), () => new Response(JSON.stringify({ zones: [{ name: 'nato', programs: [{ name: 'sirtap', vms: [{ id: '1', name: 'vm-pet', state: 'RUNNING' }] }] }] })));
    await type('pet');
    expect(await screen.findByText('petstore')).toBeInTheDocument();
    expect(await screen.findByText('vm-pet')).toBeInTheDocument();
    unmount();
    await show(async () => { throw new Error('down'); });
    await type('network');
    expect(await screen.findByText(/The catalogue does not answer/)).toBeInTheDocument();
    expect(await screen.findByText(/list of virtual machines does not answer/)).toBeInTheDocument();
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
  });
});
