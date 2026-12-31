import type { Edit, Parts } from '@internal/backstage-plugin-mailbox-common';
import { renderInTestApp } from '@backstage/test-utils';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { I18nProvider } from '../../i18n';
import type { FormKind, Target } from '../../mailboxForms';
import { formParts, KEYS, pgp, PRIVATE } from '../../mailboxFormsFixture';
import { EditForm } from './EditForm';

const asked = jest.fn();
const added = jest.fn();
const cancelled = jest.fn();
type Props = { kind: FormKind; target?: Target; part?: string; parts?: Parts; edits?: Edit[]; writable?: boolean };
const element = ({ kind, target, part = kind === 'space.set' ? 'zone' : 'sirtap', parts = formParts(), edits = [], writable = true }: Props) => (
  <EditForm parts={parts} part={part} edits={edits} kind={kind} target={target} writable={writable} onAsk={asked} onAdd={added} onCancel={cancelled} />
);
const show = (p: Props) => renderInTestApp(element(p));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
beforeEach(() => jest.clearAllMocks());

it('asks for a new user, with its channel', async () => {
  await show({ kind: 'user.add' });
  expect(button('Open the pull request')).toBeDisabled();
  type('User name', 'ana');
  type('Public key', KEYS.fresh);
  fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'orders' } });
  fireEvent.change(screen.getByLabelText('What it can do'), { target: { value: 'w' } });
  expect(screen.getByText('[new user] [can send] nato/landing sirtap: Add ana: sends in orders')).toBeInTheDocument();
  expect(screen.getByText('ana sends in orders')).toBeInTheDocument();
  expect(screen.getByText('configuration/mailboxes/nato-landing/sirtap.json')).toBeInTheDocument();
  click('Open the pull request');
  expect(asked.mock.calls).toEqual([[{ kind: 'user.add', name: 'ana', keys: [KEYS.fresh], channels: { orders: 'w' } }]]);
  expect(added).not.toHaveBeenCalled();
});

it('adds to the basket and goes on, and with a basket it reviews', async () => {
  await show({ kind: 'member.remove', target: { channel: 'orders', user: 'core' }, edits: [{ kind: 'user.key.add', name: 'edge', key: KEYS.fresh }] });
  expect(screen.queryByRole('button', { name: 'Open the pull request' })).toBeNull();
  click('Add and go on editing');
  click('Add and review');
  const edit = { kind: 'member.remove', channel: 'orders', name: 'core' };
  expect([added.mock.calls, asked.mock.calls]).toEqual([[[edit]], [[edit]]]);
});

it('the space always goes alone', async () => {
  await show({ kind: 'space.set' });
  expect(screen.queryByRole('button', { name: /Add and/ })).toBeNull();
  type('sirtap (GB)', '45');
  click('Open the pull request');
  expect(asked).toHaveBeenCalledWith({ kind: 'space.set', limits_mb: { sirtap: 45000, cistest: 20000 } });
});

it('says the MB of a size, and does not send what changes nothing', async () => {
  await show({ kind: 'channel.change', target: { channel: 'orders' } });
  expect(screen.getByLabelText('Space (GB)')).toHaveValue('10.24');
  expect(screen.getByText(/In the file: 10240 MB/)).toBeInTheDocument();
  expect(screen.getByText(/1 GB is 1000 MB here/)).toBeInTheDocument();
  expect(screen.getByText('Nothing changes yet.')).toBeInTheDocument();
  expect(button('Open the pull request')).toBeDisabled();
  expect(button('Add and go on editing')).toBeDisabled();
  type('Files stay (hours)', '80');
  click('Open the pull request');
  expect(asked).toHaveBeenCalledWith({ kind: 'channel.change', name: 'orders', keep_hours: 80 });
});

it('ties an error to its field, and only when it was typed in', async () => {
  await show({ kind: 'user.add' });
  const name = screen.getByLabelText('User name');
  expect(name).not.toBeInvalid();
  type('User name', 'edge');
  expect(name).toBeInvalid();
  expect(name).toHaveAccessibleDescription(/There is already a user edge/);
  type('User name', '');
  expect(name).toHaveAccessibleDescription(/Fill this in/);
});

it('says in an alert what stops it that is not of a field', async () => {
  const parts = formParts();
  delete (parts as Parts).sirtap;
  await show({ kind: 'channel.add', parts });
  expect(screen.getByRole('alert')).toHaveTextContent('A programme with channels needs its archive first');
  type('Channel', 'invoices');
  type('Space (GB)', '1');
  expect(screen.getByRole('alert')).toHaveTextContent('A programme with channels needs its archive first');
  expect(button('Open the pull request')).toBeDisabled();
});

describe('a private key', () => {
  it.each([PRIVATE, 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmU'])('is refused at once and stays nowhere', async text => {
    const { container } = await show({ kind: 'user.key.add', target: { user: 'edge' } });
    type('Public key', text);
    expect(screen.getByRole('alert')).toHaveTextContent('That is a private key. It was not kept');
    expect(screen.getByLabelText('Public key')).toHaveValue('');
    expect(container.innerHTML).not.toContain('notakey');
    expect(container.innerHTML).not.toContain('b3BlbnNz');
    expect(button('Open the pull request')).toBeDisabled();
    type('Public key', KEYS.fresh);
    expect(screen.queryByRole('alert')).toBeNull();
    click('Open the pull request');
    expect(asked).toHaveBeenCalledWith({ kind: 'user.key.add', name: 'edge', key: KEYS.fresh });
  });
  it('also in the block of the archive, and in a name', async () => {
    await show({ kind: 'archive.key' });
    type('Public key of the archive', '-----BEGIN PGP PRIVATE KEY BLOCK-----\nnotakey');
    expect(screen.getByLabelText('Public key of the archive')).toHaveValue('');
    cleanup();
    await show({ kind: 'user.add' });
    type('User name', PRIVATE);
    expect(screen.getByLabelText('User name')).toHaveValue('');
  });
});

it('says that a new key lets somebody new send', async () => {
  await show({ kind: 'user.key.add', target: { user: 'edge' } });
  type('Public key', KEYS.fresh);
  expect(screen.getByText('Whoever has the new key of edge can send in orders')).toBeInTheDocument();
});

it('removes the key that was chosen', async () => {
  await show({ kind: 'user.key.remove', target: { user: 'core' } });
  expect(within(screen.getByLabelText('Key to remove')).getAllByRole('option').map(o => o.textContent)).toEqual(['Choose one', expect.stringContaining('core@test'), expect.stringContaining('core-2@test')]);
  type('Key to remove', KEYS.core2);
  click('Open the pull request');
  expect(asked).toHaveBeenCalledWith({ kind: 'user.key.remove', name: 'core', index: 1, key: KEYS.core2 });
});

it.each<[FormKind, Target, string, RegExp, string]>([
  ['user.remove', { user: 'edge' }, 'Remove edge', /its open sessions end$/, ''],
  ['channel.remove', { channel: 'orders' }, 'Remove the channel orders', /cannot be taken any more$/, ''],
  ['archive.key', {}, 'Change the key of the archive of sirtap', /The private key is in a safe place/, pgp('new')],
])('%s says what happens and asks to accept it', async (kind, target, title, accept, key) => {
  await show({ kind, target });
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  if (key) type('Public key of the archive', key);
  expect(button('Open the pull request')).toBeDisabled();
  expect(button('Add and go on editing')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: accept }));
  click('Open the pull request');
  expect(asked).toHaveBeenCalledTimes(1);
});

it('asks to accept that files are deleted sooner, again when the time changes', async () => {
  await show({ kind: 'channel.change', target: { channel: 'orders' } });
  type('Files stay (hours)', '24');
  fireEvent.click(screen.getByRole('checkbox', { name: /deleted sooner/ }));
  expect(button('Open the pull request')).toBeEnabled();
  type('Files stay (hours)', '2');
  expect(button('Open the pull request')).toBeDisabled();
});

it('a reader never sees a form', async () => {
  for (const kind of ['user.add', 'space.set', 'archive.key'] as const) {
    const { container } = await show({ kind, writable: false });
    expect(container.querySelector('form, input, select, textarea, button')).toBeNull();
    cleanup();
  }
});

it('says what is gone instead of a form', async () => {
  await show({ kind: 'user.key.add', target: { user: 'edge' }, edits: [{ kind: 'user.remove', name: 'edge' }] });
  expect(screen.getByRole('alert')).toHaveTextContent('The user edge is not there');
  expect(screen.queryByRole('textbox')).toBeNull();
  click('Cancel');
  expect(cancelled).toHaveBeenCalled();
});

it('shows a strange name as text', async () => {
  const parts = formParts();
  parts.sirtap.users!['<img src=x>'] = { keys: [KEYS.other] };
  const { container } = await show({ kind: 'member.set', target: { channel: 'orders' }, parts });
  expect(container.querySelector('img')).toBeNull();
  expect(screen.getByRole('option', { name: '<img src=x>' })).toBeInTheDocument();
});

it('keeps what was typed when the files are read again', async () => {
  const { rerender } = render(element({ kind: 'channel.change', target: { channel: 'orders' } }));
  type('Files stay (hours)', '80');
  const parts = formParts();
  parts.sirtap.channels!.orders.quota_mb = 9000;
  rerender(element({ kind: 'channel.change', target: { channel: 'orders' }, parts }));
  expect(screen.getByLabelText('Files stay (hours)')).toHaveValue('80');
  expect(screen.getByLabelText('Space (GB)')).toHaveValue('9');
  click('Open the pull request');
  expect(asked).toHaveBeenCalledWith({ kind: 'channel.change', name: 'orders', keep_hours: 80 });
});

describe('the focus', () => {
  const Page = ({ stays }: { stays: boolean }) => {
    const [open, setOpen] = useState(false);
    const opener = <button id="opener" onClick={() => setOpen(true)}>Change</button>;
    return (
      <>
        <h1>Channels</h1>
        {(stays || !open) && opener}
        {open && <EditForm parts={formParts()} part="sirtap" edits={[]} kind="user.add" writable onAsk={asked} onAdd={added} onCancel={() => setOpen(false)} />}
      </>
    );
  };
  it.each([true, false])('goes to the form and back (the button stays: %s)', async stays => {
    render(<Page stays={stays} />);
    act(() => screen.getByText('Change').focus());
    click('Change');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Add a user of sirtap' })).toHaveFocus());
    click('Cancel');
    await waitFor(() => expect(screen.getByText('Change')).toHaveFocus());
  });
});

it('is sent with the keyboard, and only when it is good', async () => {
  const { container } = await show({ kind: 'channel.change', target: { channel: 'orders' } });
  const enter = () => fireEvent.submit(container.querySelector('form')!);
  enter();
  type('Files stay (hours)', '169');
  enter();
  type('Files stay (hours)', '24');
  enter();
  expect(asked).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  enter();
  expect(asked).toHaveBeenCalledTimes(1);
});

it('has no form over a file that cannot be read', async () => {
  render(<EditForm parts={formParts()} part="sirtap" edits={[]} kind="user.add" writable unread onAsk={asked} onAdd={added} onCancel={cancelled} />);
  expect(screen.getByRole('alert')).toHaveTextContent('cannot be read');
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('is in Spanish too', async () => {
  render(<I18nProvider forced="es">{element({ kind: 'user.add' })}</I18nProvider>);
  type('Nombre de usuario', 'Ana');
  expect(screen.getByLabelText('Nombre de usuario')).toHaveAccessibleDescription(/letras minúsculas/);
  expect(button('Abrir el pull request')).toBeDisabled();
});
