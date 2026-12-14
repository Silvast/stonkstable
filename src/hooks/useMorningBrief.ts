import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { MorningBrief } from '../utils/morningBrief';
import { loadLatestBrief } from '../utils/morningBriefCloud';
import { loadCloudMorningBriefEnabled } from '../utils/settingsCloud';

export type MorningBriefState =
  | { status: 'hidden' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; brief: MorningBrief | null };

/** The signed-in user's newest morning brief. Hidden when signed out or turned off. */
export function useMorningBrief(): MorningBriefState {
  const { status: authStatus } = useAuth();
  const [state, setState] = useState<MorningBriefState>({ status: 'hidden' });

  useEffect(() => {
    if (authStatus !== 'signedIn') {
      setState({ status: 'hidden' });
      return;
    }

    let active = true;
    setState({ status: 'loading' });
    Promise.all([loadCloudMorningBriefEnabled(), loadLatestBrief()])
      .then(([enabled, brief]) => {
        if (active) setState(enabled ? { status: 'ready', brief } : { status: 'hidden' });
      })
      .catch(err => {
        console.error('Could not load the morning brief:', err);
        if (active) setState({ status: 'error' });
      });

    return () => {
      active = false;
    };
  }, [authStatus]);

  return state;
}
