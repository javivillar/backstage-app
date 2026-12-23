import { configApiRef, identityApiRef } from '@backstage/core-plugin-api';
import { MockConfigApi, renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { screen } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { ConsoleHomeRedirect } from './StayInConsole';

const Where = () => <p>at {useLocation().pathname}</p>;
const open = (refs: string[]) =>
  renderInTestApp(
    <TestApiProvider
      apis={[
        [configApiRef, new MockConfigApi({ console: { enabled: true, allowedGroups: ['console-beta'] } })],
        [identityApiRef, { getBackstageIdentity: async () => ({ type: 'user' as const, userEntityRef: 'user:default/ana', ownershipEntityRefs: refs }) }],
      ]}
    >
      <Routes>
        <Route path="/" element={<ConsoleHomeRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </TestApiProvider>,
  );

it('starts in the home of the portal for who may open the console, in the classic one for the rest', async () => {
  const { unmount } = await open(['group:default/console-beta']);
  expect(await screen.findByText('at /console/home/portal')).toBeInTheDocument();
  unmount();
  await open(['user:default/ana']);
  expect(await screen.findByText('at /home')).toBeInTheDocument();
});
