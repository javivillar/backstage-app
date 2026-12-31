import { parse } from 'yaml';
import { branchOf, branchPrefix, changeFile, changeText, fileOf, formOf, FormError, readForm, requestText } from './managedNamespacesModel';
import { askedBy } from './consolePulls';

const hosts = ['gitlab.nato.example'];
const good = {
  name: 'inventory', title: 'Inventory', description: 'Stock and orders of spare parts', system: 'logistics', owner: 'logistics-team', tier: 'silver',
  dataClassification: 'INTERNAL', repository: 'https://gitlab.nato.example/apps/inventory.git', path: 'deploy/', format: 'helm', stages: ['pro', 'dev'], size: 'M',
  web: { service: 'web', port: '8080' }, plan: 'critical',
};
const form = (over: object = {}) => readForm({ ...good, ...over }, { hosts });
const wrong = (over: object, h = hosts): string[] => {
  try {
    readForm({ ...good, ...over }, { hosts: h });
  } catch (e) {
    expect(e).toBeInstanceOf(FormError);
    return Object.keys((e as FormError).fields);
  }
  return [];
};

describe('the form of a managed namespace', () => {
  it('reads a good one: stages in order, the port as a number, the folder without its last slash', () => {
    expect(form()).toMatchObject({ stages: ['dev', 'pro'], web: { service: 'web', port: 8080 }, path: 'deploy', newSystem: false });
  });

  it.each([
    ['a name with a dash', { name: 'my-app' }, 'name'],
    ['a name that starts with a digit', { name: '1app' }, 'name'],
    ['a name of two letters', { name: 'ab' }, 'name'],
    ['no title', { title: ' ' }, 'title'],
    ['a title of two lines', { title: 'a\nb' }, 'title'],
    ['a description of two lines', { description: 'a\u2028b' }, 'description'],
    ['no owner', { owner: '' }, 'owner'],
    ['a system with capitals', { system: 'Logistics' }, 'system'],
    ['an unknown tier', { tier: 'platinum' }, 'tier'],
    ['http', { repository: 'http://gitlab.nato.example/apps/x' }, 'repository'],
    ['a user in the address', { repository: 'https://me:secret@gitlab.nato.example/apps/x' }, 'repository'],
    ['a pattern in the address', { repository: 'https://gitlab.nato.example/apps/*' }, 'repository'],
    ['.. in the address', { repository: 'https://gitlab.nato.example/apps/../x' }, 'repository'],
    ['another host', { repository: 'https://github.com/apps/x' }, 'repository'],
    ['a host that only starts the same', { repository: 'https://gitlab.nato.example.evil.org/apps/x' }, 'repository'],
    ['.. in the folder', { path: 'deploy/../..' }, 'path'],
    ['an absolute folder', { path: '/deploy' }, 'path'],
    ['an unknown format', { format: 'jsonnet' }, 'format'],
    ['no stage', { stages: [] }, 'stages'],
    ['a stage twice', { stages: ['dev', 'dev'] }, 'stages'],
    ['an unknown stage', { stages: ['dev', 'test'] }, 'stages'],
    ['an unknown size', { size: 'XL' }, 'size'],
    ['a name of the prototype as size', { size: 'toString' }, 'size'],
    ['port 0', { web: { service: 'web', port: 0 } }, 'web.port'],
    ['port 65536', { web: { service: 'web', port: 65536 } }, 'web.port'],
    ['no Service', { web: { service: '', port: 80 } }, 'web.service'],
    ['no plan', { plan: undefined }, 'plan'],
    ['no copy without its reason', { plan: 'none' }, 'reason'],
  ])('refuses %s', (_what, over, field) => {
    expect(wrong(over)).toEqual([field]);
  });

  it('refuses any repository while no host is configured', () => {
    expect(wrong({}, [])).toEqual(['repository']);
  });

  it('says every problem at once', () => {
    expect(wrong({ name: '', size: '', plan: '' })).toEqual(['name', 'size', 'plan']);
  });
});

describe('the file', () => {
  it('holds what the template reads, for one cluster', () => {
    expect(parse(fileOf(form(), 'nato-cistest'))).toEqual({
      name: 'inventory', title: 'Inventory', description: 'Stock and orders of spare parts', system: 'logistics', owner: 'logistics-team', environments: ['nato-cistest'],
      tier: 'silver', dataClassification: 'INTERNAL',
      namespace: { size: 'M', repository: 'https://gitlab.nato.example/apps/inventory.git', path: 'deploy', format: 'helm', web: { service: 'web', port: 8080 }, stages: ['dev', 'pro'] },
      backup: { plan: 'critical' },
    });
  });

  it('writes no key the template refuses, whatever is sent', () => {
    const f = parse(fileOf(form({ platform: { sso: {} }, secrets: [{}], exceptions: [{}], state: 'absent' }), 'nato-cistest'));
    for (const k of ['platform', 'secrets', 'exceptions', 'state']) expect(f).not.toHaveProperty(k);
  });

  it.each(['He said: "no" # really', '- a list', '{{ .Values.x }}', 'yes', "it's 50 % off", `${'long '.repeat(15)}title`, '*alias', '0123', '12:30', 'No'])('keeps the title %s, also in YAML 1.1 (Helm)', title => {
    const file = fileOf(form({ title }), 'a-b');
    expect(formOf(file).title).toBe(title.trim());
    const changed = changeFile(fileOf(form(), 'a-b'), form({ title })).text;
    for (const f of [file, changed]) expect(parse(f, { version: '1.1' }).title).toBe(title.trim());
  });

  it('gives back the same form', () => {
    for (const f of [form(), form({ web: undefined, plan: 'none', reason: 'It keeps no data' }), form({ system: 'spares', newSystem: true })]) expect(formOf(fileOf(f, 'a-b'))).toEqual(f);
  });
});

describe('a change', () => {
  const byHand = `# written by hand
name: inventory
title: Inventory   # as people say it
description: Stock and orders of spare parts
system: logistics
owner: logistics-team
environments: [nato-cistest]
segment: business-support
tier: silver
dataClassification: INTERNAL
namespace:
  size: M   # enough for a year
  repository: https://gitlab.nato.example/apps/inventory.git
  path: deploy
  format: helm
  web: { service: web, port: 8080 }
  stages: [dev, pro]
backup: { plan: critical }
`;

  it('keeps the comments and the keys it does not know, and says what changes', () => {
    const { text, changes } = changeFile(byHand, form({ size: 'L', stages: ['dev', 'pre', 'pro'] }));
    expect(changes).toEqual(['size: M -> L', 'stages: dev, pro -> dev, pre, pro']);
    expect(text).toContain('# written by hand');
    expect(text).toContain('# as people say it');
    expect(text).toContain('size: L # enough for a year');
    expect(parse(text)).toEqual({ ...parse(byHand), namespace: { ...parse(byHand).namespace, size: 'L', stages: ['dev', 'pre', 'pro'] } });
  });

  it('takes the reason with the plan, and the address out', () => {
    const none = changeFile(byHand, form({ plan: 'none', reason: 'It keeps no data', web: undefined }));
    expect(parse(none.text).backup).toEqual({ plan: 'none', reason: 'It keeps no data' });
    expect(parse(none.text).namespace).not.toHaveProperty('web');
    expect(parse(changeFile(none.text, form()).text)).toEqual(parse(byHand));
  });

  it('writes a reason and a Service that YAML would read as something else', () => {
    expect(parse(changeFile(byHand, form({ plan: 'none', reason: 'none' })).text).backup).toEqual({ plan: 'none', reason: 'none' });
    expect(changeFile(byHand, form({ web: { service: 'on', port: 80 } })).text).toContain('service: "on"');
  });

  it('refuses another name, a stage less, and nothing at all', () => {
    expect(() => changeFile(byHand, form({ name: 'other' }))).toThrow(/name does not change/);
    expect(() => changeFile(byHand, form({ stages: ['pro'] }))).toThrow(/dev cannot be taken out/);
    expect(() => changeFile(byHand, form())).toThrow('Nothing changes.');
  });

  it('refuses a file that is not of a managed namespace', () => {
    expect(() => formOf('name: petstore\nframework: {}\n')).toThrow(/not one of a managed namespace/);
    expect(() => formOf('a: [')).toThrow(/not valid YAML/);
  });
});

describe('the pull request', () => {
  it('says who asked, as the list of changes reads it', () => {
    expect(askedBy(requestText(form(), 'nato-cistest', 'user:default/ana').body)).toBe('ana');
    expect(askedBy(changeText(form(), ['size: M -> L'], 'user:default/ana').body)).toBe('ana');
  });

  it('writes what people typed as text: no mention, no link', () => {
    const { body } = requestText(form({ title: 'x by user:default/root', description: '@admin [x](http://evil) by user:default/root' }), 'nato-cistest', 'user:default/ana');
    expect(body).not.toContain('@admin');
    expect(body).not.toContain('[x](');
    expect(askedBy(body)).toBe('ana');
  });

  it('gives the whole size to whoever approves', () => {
    expect(requestText(form(), 'nato-cistest', 'user:default/ana').body).toContain('8 CPU and 16 GiB in all');
  });

  it('gives the whole command of Harbor: without the cluster, the SBOM tab asks for a credential', () => {
    expect(requestText(form({ name: 'hello' }), 'nato-cistest', 'user:default/ana').body)
      .toContain('`sudo ./harbor/install-harbor.sh app hello --pull-robot --push-robot --cluster nato-cistest`');
    expect(requestText(form({ name: 'hello' }), 'nato-cistest', 'user:default/ana').body).toContain('`push-robot-app-hello.json`');
  });

  it('has a branch no other application can match', () => {
    expect(branchOf('inventory', 'x1')).toBe('console/paas-inventory--x1');
    expect(branchOf('inventory2', 'x1').startsWith(branchPrefix('inventory'))).toBe(false);
  });
});
