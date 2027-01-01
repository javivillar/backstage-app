import type { ProgrammeFile, ZoneFile } from '@internal/backstage-plugin-mailbox-common';
import type { MailboxFiles, MailboxView } from './mailbox';
import answers from './mailboxAnswers.json';
import host from './mailboxHost.json';

/** The mailbox of nato/landing for the tests: two programmes, as the files of git and as the host publishes it. The time of all of it is NOW. */
export const NOW = Date.parse('2026-12-31T10:00:00Z');
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const seconds = (minutes: number) => Math.floor(NOW / 1000) - minutes * 60;
const KEY = 'ssh-ed25519 AAAAexample';
const box = { zone: 'nato', program: 'landing', name: 'sftpgo-0' };
const pgp = '-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nexample\n-----END PGP PUBLIC KEY BLOCK-----';

const zone: ZoneFile = { part: 'zone', ...box, limits_mb: { sirtap: 40000, cistest: 20000 } };
const sirtap: ProgrammeFile = {
  part: 'sirtap', ...box,
  users: { 'app-orders': { keys: [KEY] }, 'j.perez': { keys: [KEY, KEY] }, 'm.lang': { keys: [KEY] } },
  channels: {
    orders: { quota_mb: 10000, keep_hours: 48, members: { 'app-orders': 'r', 'j.perez': 'w' } },
    drawings: { quota_mb: 8000, max_file_mb: 1024, members: { 'j.perez': 'rw' } },
  },
  archive: { public_key: pgp, collector_key: KEY, outbox_mb: 15000, keep_days: 1825, limit_gb: 100 },
};
const cistest: ProgrammeFile = {
  part: 'cistest', ...box,
  users: { trial: { keys: [KEY] } },
  channels: { exchange: { quota_mb: 4000, members: { trial: 'rw' } } },
  archive: { public_key: pgp, collector_key: KEY, outbox_mb: 5000, keep_days: 365, limit_gb: 20 },
};

/** The digests that the backend gives of the files of nato/landing (mailboxAnswers.json): the host has read these same ones. */
const { zone: z, sirtap: s, cistest: c } = answers.good.body.mailboxes[0].parts;
export const DIGESTS = { zone: z.digest, sirtap: s.digest, cistest: c.digest };

/** New copies each time: a test changes what it wants. */
export const mailboxFiles = (): MailboxFiles => copyOf({ dir: 'nato-landing', ...box, parts: { zone: { file: zone, rev: 'z1', digest: DIGESTS.zone }, sirtap: { file: sirtap, rev: 's1', digest: DIGESTS.sirtap }, cistest: { file: cistest, rev: 'c1', digest: DIGESTS.cistest } } });
export const mailboxView = (): MailboxView => copyOf({
  ...box, published: 'd'.repeat(64), served_m2m: 'e'.repeat(64), cut: false,
  parts: { zone: { git: DIGESTS.zone, published: DIGESTS.zone, problems: [] }, sirtap: { git: DIGESTS.sirtap, published: DIGESTS.sirtap, problems: [] }, cistest: { git: DIGESTS.cistest, published: DIGESTS.cistest, problems: [] } },
  programmes: {
    sirtap: { connected: true, why: '', backup: true, address: '10.102.201.6', sources: ['192.0.2.0/24'], realm: 'refresquito' },
    cistest: { connected: true, why: '', backup: true, address: '10.102.202.6', sources: ['198.51.100.0/26'], realm: 'refresquito' },
    a400m: { connected: false, why: 'it has no limit in zone.json', backup: false, sources: [], realm: 'refresquito' },
  },
  report: {
    vm: 'sftpgo-0', at: at(3), applied: 'd'.repeat(64), result: 'ok', disk_mb: 100000, used_mb: 6700,
    parts: {
      zone: { result: 'ok', problems: [] },
      sirtap: {
        result: 'ok', problems: [], keycloak: 'ok',
        users: { 'app-orders': { keycloak: 'ok', last_login: seconds(20) }, 'j.perez': { keycloak: 'ok', last_login: 0 }, 'm.lang': { keycloak: 'not_in_group', last_login: null }, 'archive-collector': { keycloak: 'ok', last_login: seconds(1) } },
        archive: { files: 12, used_mb: 6100, outbox_files: 0, outbox_mb: 0, oldest: null, last_collected: seconds(1), seq: 4182, sha256: 'a'.repeat(64), queue_files: 0, queue_oldest: null },
      },
      cistest: {
        result: 'ok', problems: [], keycloak: 'ok',
        users: { trial: { keycloak: 'ok', last_login: seconds(3000) }, 'archive-collector': { keycloak: 'ok', last_login: seconds(1) } },
        archive: { files: 1, used_mb: 600, outbox_files: 0, outbox_mb: 0, oldest: null, last_collected: seconds(1), seq: 96, sha256: null, queue_files: 0, queue_oldest: null },
      },
    },
  },
});

/** The same mailbox as the code of the host makes it (the note of mailboxHost.json says how), with the files it read and their digests, as the backend gives them. */
export const hostView = () => copyOf(host.view) as unknown as MailboxView;
export const hostFiles = (): MailboxFiles => copyOf({ dir: 'nato-landing', ...box, parts: Object.fromEntries(Object.entries(host.git).map(([part, file]) => [part, { file, rev: part, digest: host.view.parts[part as keyof typeof host.git].git }])) }) as unknown as MailboxFiles;

function copyOf<T>(x: T): T {
  return JSON.parse(JSON.stringify(x));
}
