import { useEffect, useState } from 'react';
import type { ClubFrontDoor, ClubId } from '@obc/shared';
import { clubFrontDoor } from '../api';
import { rememberFrontDoor, rememberedFrontDoor } from './frontDoor';

/**
 * The club to name on the sign-in page, or null when nothing says which
 * (see `frontDoor.ts` for the order). `linkedClubId` is the club whose own
 * sign-in page this is (`/c/{clubId}`), if any.
 *
 * Starts with what this device remembers, so a returning member sees their
 * club at once, and corrects itself when the server answers. On a club's
 * own page only that club is ever shown: the remembered one is used only
 * if it is the same club.
 */
export function useFrontDoorClub(linkedClubId?: ClubId): ClubFrontDoor | null {
  const [club, setClub] = useState<ClubFrontDoor | null>(() => {
    const remembered = rememberedFrontDoor();
    return !linkedClubId || remembered?.id === linkedClubId ? remembered : null;
  });

  useEffect(() => {
    let cancelled = false;
    clubFrontDoor({ ...(linkedClubId ? { clubId: linkedClubId } : {}), host: window.location.host.toLowerCase() })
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
  }, [linkedClubId]);

  return club;
}
