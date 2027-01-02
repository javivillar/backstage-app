import type { MailboxFile, Parts, ProgrammeFile, ZoneFile } from '@internal/backstage-plugin-mailbox-common';

/** A good mailbox for the tests of the forms: keys and files that the rules accept. */
const key = (letter: string, name: string) => `ssh-ed25519 ${btoa(`\0\0\0\x0bssh-ed25519\0\0\0 ${letter.repeat(32)}`)} ${name}`;
export const KEYS = { edge: key('a', 'edge@test'), core: key('b', 'core@test'), core2: key('c', 'core-2@test'), collector: key('d', 'backup@test'), trial: key('e', 'trial@test'), trialCollector: key('f', 'backup-2@test'), fresh: key('g', 'fresh@test'), other: key('h', 'other@test') };
export const pgp = (text: string) => `-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n${text}\n-----END PGP PUBLIC KEY BLOCK-----`;
/** Not a key: only what a private one looks like. */
export const PRIVATE = '-----BEGIN OPENSSH PRIVATE KEY-----\nnotakey\n-----END OPENSSH PRIVATE KEY-----';

const box = { zone: 'nato', program: 'landing', name: 'sftpgo-0' };
const files: Parts = {
  zone: { part: 'zone', ...box, limits_mb: { sirtap: 40000, cistest: 20000 } },
  sirtap: {
    part: 'sirtap', ...box,
    users: { edge: { keys: [KEYS.edge] }, core: { keys: [KEYS.core, KEYS.core2] } },
    channels: {
      orders: { quota_mb: 10240, members: { edge: 'w', core: 'r' } },
      drawings: { quota_mb: 8000, max_file_mb: 1024, keep_hours: 48, members: { core: 'rw' } },
    },
    archive: { public_key: pgp('sirtap'), collector_key: KEYS.collector, outbox_mb: 15000, keep_days: 1825, limit_gb: 100 },
  },
  cistest: {
    part: 'cistest', ...box,
    users: { trial: { keys: [KEYS.trial] } },
    channels: { exchange: { quota_mb: 4000, members: { trial: 'rw' } } },
    archive: { public_key: pgp('cistest'), collector_key: KEYS.trialCollector, outbox_mb: 5000, limit_gb: 20 },
  },
};
/** New copies each time: a test changes what it wants. */
export const formParts = () => JSON.parse(JSON.stringify(files)) as Parts & { zone: ZoneFile; sirtap: ProgrammeFile; cistest: ProgrammeFile };
export const gitParts = (parts: Parts = formParts()): Record<string, { file?: MailboxFile; rev?: string }> =>
  Object.fromEntries(Object.entries(parts).map(([part, file]) => [part, { file, rev: `${part}-1` }]));
