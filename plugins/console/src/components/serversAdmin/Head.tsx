import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

/** The title of a part of a server. */
export const Head = ({ children }: { children: ReactNode }) => (
  <Typography variant="h6" component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
    {children}
  </Typography>
);
