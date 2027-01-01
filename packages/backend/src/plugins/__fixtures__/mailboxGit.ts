import { createHash } from 'node:crypto';

const id = { zone: 'nato', program: 'landing', name: 'sftpgo-0' };
const DIR = 'configuration/mailboxes/nato-landing';
/** The files of a mailbox: sirtap has its file, cistest only space, and "stray" cannot be read. */
export const mailboxFiles = (): Record<string, string> => ({
  [`${DIR}/zone.json`]: JSON.stringify({ part: 'zone', ...id, limits_mb: { sirtap: 40000, cistest: 20000 } }),
  [`${DIR}/sirtap.json`]: JSON.stringify({ part: 'sirtap', ...id, channels: { orders: { quota_mb: 100, members: {} } } }),
  [`${DIR}/stray.json`]: '{',
});

/** GitHub with those files and nothing else; without files, it does not answer. */
export const gitWith = (files?: Record<string, string>) => async (input: unknown) => {
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (!files) return answer({}, 500);
  const path = decodeURIComponent(new URL(String(input)).pathname).replace('/repos/o/infra/contents/', '');
  const sha = (raw: string) => createHash('sha1').update(raw).digest('hex');
  if (path in files) return answer({ size: files[path].length, content: Buffer.from(files[path]).toString('base64'), sha: sha(files[path]) });
  const inside = [...new Set(Object.keys(files).filter(f => f.startsWith(`${path}/`)).map(f => f.slice(path.length + 1).split('/')[0]))];
  if (!inside.length) return answer({}, 404);
  return answer(inside.map(name => {
    const own = `${path}/${name}`;
    return own in files ? { name, path: own, sha: sha(files[own]), type: 'file' } : { name, path: own, sha: 'd', type: 'dir' };
  }));
};
