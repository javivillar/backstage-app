import { createContext, useContext } from 'react';
import type { Service } from '../../services';

/** What the frame gives to the home pages: the services this person can use and the ones visited last. */
export const FrameContext = createContext<{ services: Service[]; recents: Service[] }>({ services: [], recents: [] });
export const useFrame = () => useContext(FrameContext);
