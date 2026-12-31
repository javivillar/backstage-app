import { summariseZone } from './clusterZone';

const seen = {
  zone: 'nato', program: 'landing', name: 'sftpgo-0', published: 'd'.repeat(64), served_m2m: null, cut: true,
  parts: { zone: { git: '1', published: '1', problems: [] }, sirtap: { git: '2', published: null, problems: ['<b>: refused'] } },
  programmes: { sirtap: { connected: false, why: 'no source', backup: true, backup_known: false, address: '10.0.0.6', sources: ['192.0.2.0/24'], sources_known: true, realm: 'refresquito' } },
  report: {
    vm: 'sftpgo-0', at: '2026-12-31T10:00:00+00:00', applied: 'none', result: 'refused', disk_mb: 100000, used_mb: 10,
    parts: { sirtap: { result: 'refused', problems: ['x'], keycloak: 'ok', users: { ana: { keycloak: 'missing', last_login: null } }, archive: { files: 1, used_mb: 2, outbox_files: 0, outbox_mb: 0, oldest: null, last_collected: 5, seq: 7, sha256: null, queue_files: 0, queue_oldest: null } } },
  },
};
const read = (mailboxes: unknown) => summariseZone({ zones: [], mailboxes }).mailboxes;

describe('the mailboxes that the host publishes', () => {
  it('come with the shape of the host', () => {
    expect(read([seen])).toEqual([seen]);
  });
  it('are not known when the host says nothing of them, which is not the same as none', () => {
    expect(summariseZone({ zones: [] })).not.toHaveProperty('mailboxes');
    expect(read(null)).toBeUndefined();
    expect(read([])).toEqual([]);
  });
  it('keep what is not known as not known', () => {
    expect(read([{ ...seen, report: null, programmes: null }])).toEqual([{ ...seen, report: null, programmes: null }]);
    expect(read([{ zone: 'nato', program: 'landing' }])).toEqual([{ zone: 'nato', program: 'landing' }]);
  });
  it('lose the fields that are not known here and the ones of another type', () => {
    const more = {
      ...seen, secret: 'x', cut: 'yes', published: 5,
      parts: { sirtap: { git: '2', problems: ['a', 5, {}], secret: 'x' }, bad: 7 },
      programmes: { sirtap: { connected: 'no', secret: 'x', sources: 'all' } },
      report: { vm: 'sftpgo-0', secret: 'x', result: 'ok', disk_mb: '5', parts: { sirtap: { result: 'ok', users: { ana: { keycloak: 'odd', last_login: 'x', ip: '1' } }, archive: { files: -1, list: ['a.pdf'] } }, bad: null } },
    };
    expect(read([more, null, 'x', { zone: 5 }])).toEqual([{
      zone: 'nato', program: 'landing', name: 'sftpgo-0', served_m2m: null,
      parts: { sirtap: { git: '2', problems: ['a'] } }, programmes: { sirtap: {} },
      report: { vm: 'sftpgo-0', result: 'ok', parts: { sirtap: { result: 'ok', users: { ana: {} }, archive: {} } } },
    }]);
    // a report that does not say how it went says nothing
    expect(read([{ ...seen, report: { ...seen.report, result: 'odd' } }])![0].report).toBeNull();
  });
  it('take __proto__ as a name', () => {
    const odd = JSON.parse('{"zone":"nato","program":"landing","parts":{"__proto__":{"git":"1"}}}');
    expect(Object.keys(read([odd])![0].parts!)).toEqual(['__proto__']);
  });
});
