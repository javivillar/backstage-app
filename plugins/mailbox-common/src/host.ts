import { LIMITS, parseFile } from './rules';
import { MailboxFile, Problem } from './types';

// What configuration/mailboxes.py of the host does with a file besides its rules: it writes it again with no spaces and in
// ASCII, and that text is what it measures (_size) and what it makes the digest of (_digest).

const ZONE_PROGRAM = /^[a-z][a-z0-9]{1,5}-landing$/;
/** If a zone and a segregation can have a mailbox: the names of its folder. They go into commands only when they can. */
export const isMailbox = (zone: unknown, program: unknown): boolean =>
  typeof zone === 'string' &&
  typeof program === 'string' &&
  ZONE_PROGRAM.test(`${zone}-${program}`);

const ascii = (json: string) =>
  json.replace(
    /[\u007f-\uffff]/g,
    letter => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** The bytes of a file as the host measures it. */
export const sizeOf = (file: MailboxFile): number =>
  ascii(JSON.stringify(file)).length;

/** Why the host refuses a file for its size, that `problems` does not say because the library does not know it. */
export const oversize = (file: MailboxFile): Problem | undefined =>
  sizeOf(file) > LIMITS.partBytes
    ? { key: 'file.tooLarge', vars: { most: `${LIMITS.partBytes / 1024} KB` } }
    : undefined;

/** A text, a number or a space of JSON; the rest is written the same by everybody. */
const TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|[ \t\n\r]+|[-\d][^\s,\]}]*/g;

/**
 * The text of a file as the host writes it, for its digest: the same tokens in the same order, because an object of JavaScript
 * would put the names that are whole numbers first. Nothing when it is not known: a file that cannot be read, or with a
 * number that Python writes in its own way (1.0, 1e3), which the host refuses anyway.
 */
export function hostText(raw: string | Uint8Array): string | undefined {
  if ('problem' in parseFile(raw)) return undefined;
  const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  let known = true;
  const written = text.replace(TOKEN, token => {
    if (token[0] === '"') return ascii(JSON.stringify(JSON.parse(token)));
    if (!token.trim()) return '';
    // over 4300 digits Python does not read it
    if (/^-?\d{1,4000}$/.test(token)) return BigInt(token).toString();
    known = false;
    return token;
  });
  return known ? written : undefined;
}
