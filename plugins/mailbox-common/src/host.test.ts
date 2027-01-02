import { createHash } from 'crypto';
import { TextDecoder, TextEncoder } from 'util';
import { hostText, isMailbox, oversize, sizeOf } from './host';
import digests from './hostDigests.json';
import { MailboxFile } from './types';

// jsdom does not have it; the browsers and Node do
Object.assign(globalThis, { TextDecoder });

const bytes = (text: string) => new TextEncoder().encode(text);
const all = Object.entries(digests.cases);

describe('the text of a file as the host writes it', () => {
  it.each(all)('%s: has the digest and the size that Python gives', (_, c) => {
    for (const raw of [c.raw, bytes(c.raw)]) {
      const text = hostText(raw)!;
      expect(createHash('sha256').update(text).digest('hex')).toBe(c.digest);
      expect(text).toHaveLength(c.size);
    }
  });

  it('the order of the names of digits is the one of the file', () => {
    expect(hostText('{"b":1, "7":2, "2":3}')).toBe('{"b":1,"7":2,"2":3}');
  });

  it.each([
    ['is not JSON', '{'],
    ['has a field twice', '{"a":1,"a":2}'],
    // the host writes these in its own way, and refuses the file: never a digest that could not be the same
    ['has a number with a point', '{"a": 1.0}'],
    ['has a number with an exponent', '{"a": 1e3}'],
  ])('is not known when it %s', (_, raw) => {
    expect(hostText(raw)).toBeUndefined();
  });
});

describe('the size of a file for the host', () => {
  const zone = (name: string) =>
    ({ part: 'zone', zone: 'nato', program: 'landing', name, limits_mb: {} } as MailboxFile);
  const room = 256 * 1024 - sizeOf(zone(''));

  it('is the one of its text, without spaces and in ASCII', () => {
    for (const [, { raw, size }] of all.filter(([name]) => name !== 'whole numbers'))
      expect(sizeOf(JSON.parse(raw))).toBe(size);
  });

  it('is refused over 256 KB, and not at it', () => {
    expect(oversize(zone('x'.repeat(room)))).toBeUndefined();
    expect(oversize(zone('x'.repeat(room + 1)))).toEqual({
      key: 'file.tooLarge',
      vars: { most: '256 KB' },
    });
    // six bytes each
    expect(oversize(zone('é'.repeat(room / 5)))).toBeDefined();
  });
});

it.each([
  ['nato', 'landing', true],
  ['nato', 'integration', false],
  ['NATO', 'landing', false],
  ['nato; rm -rf ~', 'landing', false],
  ['nato\n', 'landing', false],
  ['n', 'landing', false],
  ['nato', 'landing\n', false],
  [undefined, 'landing', false],
])('%j/%j can be a mailbox: %s', (zone, program, good) => {
  expect(isMailbox(zone, program)).toBe(good);
});
