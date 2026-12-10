import { useEffect, useState } from 'react';
import type { ClubFrontDoor } from '@obc/shared';
import { clubFrontDoor } from '../api';
import { linkedClubId, rememberFrontDoor, rememberedFrontDoor } from './frontDoor';

/**
 * The club to name on the sign-in page, or null when nothing says which
 * (see `frontDoor.ts` for the order). Starts with what this device
 * remembers and corrects itself once the server answers; a failed lookup
 * leaves the remembered club in place.
 */
export function useFrontDoorClub(): ClubFrontDoor | null {
  const [club, setClub] = useState<ClubFrontDoor | null>(() => rememberedFrontDoor());

  useEffect(() => {
    let cancelled = false;
    const linked = linkedClubId();
    clubFrontDoor({ ...(linked ? { clubId: linked } : {}), host: window.location.host.toLowerCase() })
      .then((result) => {
        if (cancelled || !result.club) return;
        setClub(result.club);
        rememberFrontDoor(result.club);
      })
      .catch(() => {
        // Not worth an error on a sign-in page: the product's name still shows.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return club;
}
