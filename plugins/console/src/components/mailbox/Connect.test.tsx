import { renderInTestApp } from '@backstage/test-utils';
import { fireEvent, screen, within } from '@testing-library/react';
import { Connect } from './Connect';

const space = jest.fn();
const start = jest.fn();
const show = (p: Partial<Parameters<typeof Connect>[0]> = {}) => renderInTestApp(<Connect zone="nato" program="landing" writable gatewayTo="/gateway" onSpace={space} onStart={start} {...p} />);
const type = (value: string) => fireEvent.change(screen.getByLabelText('Programme'), { target: { value } });
beforeEach(() => jest.clearAllMocks());

it('has the five steps in order, with their commands', async () => {
  const { container } = await show({ gatewayAddress: '10.110.2.9' });
  expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Before you start', 'Give the programme some space', 'Let its networks in by SFTP', 'Prepare its backup server', 'Declare the archive, the users and the channels', 'Create its client in Keycloak']);
  type('a400m');
  expect([...container.querySelectorAll('pre')].map(p => p.textContent)).toEqual([
    'sudo refresquito-backup mailbox setup a400m --host 10.110.2.9 --user a400m.archive-collector',
    'sudo ./configuration.py mailbox-keycloak nato a400m > ~/mailbox-a400m.txt',
  ]);
  expect(screen.getByRole('link', { name: 'Open the gateway' })).toHaveAttribute('href', '/gateway');
});
it('says what has to be there before, and what a person has to compare', async () => {
  await show({ programme: 'sirtap' });
  const before = screen.getByRole('list', { name: 'Before you start' });
  expect(before).toHaveTextContent(/core server and the backup server of the programme/);
  expect(before).toHaveTextContent(/OpenPGP.*in two places/);
  const steps = within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem');
  expect(steps[2]).toHaveTextContent(/host key of the mailbox.*If it is not the same, answer no/);
  expect(steps[2]).toHaveTextContent(/less than 1825 days.*--keep-days N.*the same number as in git/);
  expect(steps[4]).toHaveTextContent(/It only prints/);
  expect(steps[4]).toHaveTextContent(/steps 1 and 2 merged and published.*the mailbox has reported/);
  expect(steps[4]).toHaveTextContent(/Compare the key of the mailbox.*paste the rest on the core server of the programme.*put the users in the group/i);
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
  expect(writeText).toHaveBeenCalledWith('sudo ./configuration.py mailbox-keycloak nato sirtap > ~/mailbox-sirtap.txt');
  Object.assign(navigator, { clipboard: undefined });
  fireEvent.click(screen.getAllByRole('button', { name: /Copy the command/ })[0]);
  expect(await screen.findByText(/It could not be copied/)).toBeInTheDocument();
});
