import { ownerRef } from './PortalHome';

it('turns an owner into an entity ref', () => {
  expect(ownerRef('team-pets')).toBe('group:default/team-pets');
  expect(ownerRef('group:team-pets')).toBe('group:default/team-pets');
  expect(ownerRef('Group:Default/Team-Pets')).toBe('group:default/team-pets');
  expect(ownerRef(undefined)).toBeUndefined();
});
