import { renderInTestApp } from '@backstage/test-utils';
import { fireEvent, screen } from '@testing-library/react';
import { Connect } from './Connect';

const space = jest.fn();
const start = jest.fn();
const show = (p: Partial<Parameters<typeof Connect>[0]> = {}) => renderInTestApp(<Connect zone="nato" program="landing" writable gatewayTo="/gateway" onSpace={space} onStart={start} {...p} />);
const type = (value: string) => fireEvent.change(screen.getByLabelText('Programme'), { target: { value } });
beforeEach(() => jest.clearAllMocks());

it('has the five steps in order, with their commands', async () => {
  const { container } = await show({ gatewayAddress: '10.110.2.9' });
  expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Give the programme some space', 'Let its networks in by SFTP', 'Prepare its backup server', 'Declare the archive, the users and the channels', 'Create its client in Keycloak']);
  type('a400m');
  expect([...container.querySelectorAll('pre')].map(p => p.textContent)).toEqual([
    'sudo refresquito-backup mailbox setup nato-landing --host 10.110.2.9 --user a400m.archive-collector',
    'sudo ./configuration.py mailbox-keycloak nato a400m',
  ]);
  expect(screen.getByRole('link', { name: 'Open the gateway' })).toHaveAttribute('href', '/gateway');
});
it('never puts in a command what is not a name', async () => {
  const { container } = await show();
  type('x; rm -rf /');
  expect(screen.getByLabelText('Programme')).toBeInvalid();
  expect(container.querySelector('ol')!.textContent).not.toContain('rm -rf');
  expect(container.querySelector('ol')!.textContent).toContain('--host <gateway> --user <programme>.archive-collector');
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
});
it('starts the forms with the programme', async () => {
  const { rerender } = await show({ programmes: ['a400m'] });
  type('occar');
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
  expect(screen.getByText('The programme needs its space first (step 1, merged).')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Share the space' }));
  expect(space).toHaveBeenCalledWith('occar');
  type('a400m');
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  expect(start).toHaveBeenCalledWith('a400m');
  expect(rerender).toBeDefined();
});
it('says what is done, and only what is known', async () => {
  await show({ programme: 'sirtap', programmes: ['sirtap'], done: p => (p === 'sirtap' ? { space: true, gateway: false } : {}) });
  expect(screen.getAllByText('Done')).toHaveLength(1);
  type('other');
  expect(screen.queryByText('Done')).toBeNull();
});
it('a reader has the steps and no button that changes', async () => {
  await show({ writable: false, programmes: ['sirtap'], programme: 'sirtap' });
  expect(screen.queryByRole('button', { name: /Start|Share the space/ })).toBeNull();
  expect(screen.getAllByRole('button', { name: /Copy the command/ })).toHaveLength(2);
});
it('copies a command, or says that it could not', async () => {
  const writeText = jest.fn(async () => undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await show({ programme: 'sirtap' });
  fireEvent.click(screen.getAllByRole('button', { name: /Copy the command/ })[1]);
  expect(await screen.findByText('Copied')).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith('sudo ./configuration.py mailbox-keycloak nato sirtap');
  Object.assign(navigator, { clipboard: undefined });
  fireEvent.click(screen.getAllByRole('button', { name: /Copy the command/ })[0]);
  expect(await screen.findByText(/It could not be copied/)).toBeInTheDocument();
});
