/**
 * Decides which club the app is showing (plan §21 B14) and tells the API
 * layer, so club-scoped callables carry the same `clubId` the screens read.
 *
 * The signed-in person's clubs come from `users/{uid}.clubIds`, which the
 * server maintains. With one club there is nothing to choose and nothing
 * extra on screen. With several, the header offers a switcher (`AppShell`);
 * the choice is remembered per person on this device.
 *
 * The person-centred screens (My card, Calendar) merge the clubs the person
 * has chosen to show (`shownClubIds`, saved on their account);
 * every other screen shows the current club only.
 *
 * Sits above `AuthProvider`, because that provider reads the person's
 * membership of the *current* club — so the club has to be known first.
 * While a signed-in person's clubs are still loading, nothing below is
 * rendered: showing the default club for a moment would tell a member of
 * another club that they are not a member at all.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { clubPaths, paths, type Club, type ClubId, type UserDoc } from '@obc/shared';
import { setCurrentClubId, setHiddenClubs } from '../api';
import { auth, db } from '../firebase';
import { rememberFrontDoor } from './frontDoor';
import { ClubContext, ClubsContext, type ClubsState } from './ClubContext';
import {
  chooseClub,
  readStoredClub,
  resolveShownClubs,
  storeClub,
  hiddenForShown,
} from './clubChoice';

/** What the header and the club badges need from a club's record. */
interface ClubLabel {
  name: string;
  shortName: string;
  colour?: string;
}

interface Memberships {
  /** The uid these belong to — stale results for a previous user are ignored. */
  uid: string;
  clubIds: ClubId[];
  /** `users/{uid}.hiddenClubIds`: the account's "Clubs shown" choice. */
  hiddenClubIds: ClubId[];
}

export function ClubProvider({ children }: { children: ReactNode }) {
  /** `undefined` until Firebase Auth has reported; `null` when signed out. */
  const [uid, setUid] = useState<string | null | undefined>(undefined);
  const [memberships, setMemberships] = useState<Memberships | null>(null);
  const [selected, setSelected] = useState<ClubId | null>(null);
  const [labels, setLabels] = useState<Record<ClubId, ClubLabel>>({});
  /**
   * A "Clubs shown" change the person has just made, shown at once while the
   * server saves it; cleared when the account's copy arrives (or the save fails).
   */
  const [pendingHidden, setPendingHidden] = useState<ClubId[] | null>(null);

  useEffect(() => onAuthStateChanged(auth, (u) => setUid(u?.uid ?? null)), []);

  useEffect(() => {
    if (!uid) return;
    setSelected(readStoredClub(uid));
    setPendingHidden(null);
    return onSnapshot(
      doc(db, paths.user(uid)),
      (snap) => {
        const user = snap.data() as UserDoc | undefined;
        setMemberships({ uid, clubIds: user?.clubIds ?? [], hiddenClubIds: user?.hiddenClubIds ?? [] });
      },
      (err) => {
        // Could not read the index: carry on with the default club rather than
        // block the whole app. `AuthProvider` reports any real problem.
        console.error('subscription_failed', 'user_clubs', err.code);
        setMemberships({ uid, clubIds: [], hiddenClubIds: [] });
      },
    );
  }, [uid]);

  const loaded = uid === null || (uid !== undefined && memberships?.uid === uid);
  const clubIds = useMemo(
    () => (uid && memberships?.uid === uid ? memberships.clubIds : []),
    [uid, memberships],
  );
  const currentClubId = chooseClub(clubIds, selected);

  // Club names, for the header. Only clubs the person belongs to are readable.
  const clubIdsKey = clubIds.join(',');
  useEffect(() => {
    let cancelled = false;
    for (const clubId of clubIdsKey ? clubIdsKey.split(',') : []) {
      getDoc(doc(db, paths.club(clubId)))
        .then((snap) => {
          const club = snap.data() as Club | undefined;
          if (cancelled || !club?.name) return;
          const label: ClubLabel = {
            name: club.name,
            shortName: club.shortName || club.name,
            ...(club.colour ? { colour: club.colour } : {}),
          };
          setLabels((prev) => ({ ...prev, [clubId]: label }));
        })
        .catch(() => {
          // The id is shown instead; not worth an error state.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [clubIdsKey]);

  // The sign-in page names the club last used on this device (plan §21 B14.9).
  const currentLabel = uid ? labels[currentClubId] : undefined;
  useEffect(() => {
    if (currentLabel) rememberFrontDoor({ id: currentClubId, ...currentLabel });
  }, [currentClubId, currentLabel]);

  const cp = useMemo(() => {
    // Set while rendering, not in an effect: children may issue a callable
    // from their own effects, which run before a parent's.
    setCurrentClubId(currentClubId);
    return clubPaths(currentClubId);
  }, [currentClubId]);

  const selectClub = useCallback(
    (clubId: ClubId) => {
      if (uid) storeClub(uid, clubId);
      setSelected(clubId);
    },
    [uid],
  );

  const savedHidden = useMemo(
    () => (uid && memberships?.uid === uid ? memberships.hiddenClubIds : []),
    [uid, memberships],
  );
  const hidden = pendingHidden ?? savedHidden;

  // The choice lives on the person's account (`setHiddenClubs`), so it is the
  // same on every device. It is applied here at once and confirmed by the
  // `users/{uid}` snapshot; if saving fails it falls back to what is saved.
  const savesInFlight = useRef(0);
  const setShownClubs = useCallback(
    (shown: ClubId[]) => {
      const next = hiddenForShown(clubIds, shown);
      if (!next) return; // would show no club at all
      setPendingHidden(next);
      savesInFlight.current += 1;
      setHiddenClubs({ hiddenClubIds: next })
        .then((res) => {
          // Usually the snapshot has already said so; this covers the gap if it has not.
          setMemberships((prev) => (prev ? { ...prev, hiddenClubIds: res.hiddenClubIds } : prev));
        })
        .catch((err: { code?: string }) => {
          console.error('callable_failed', 'setHiddenClubs', err.code);
        })
        .finally(() => {
          // Only the last of several quick changes hands back to the saved copy.
          savesInFlight.current -= 1;
          if (savesInFlight.current === 0) setPendingHidden(null);
        });
    },
    [clubIds],
  );

  const clubsState = useMemo<ClubsState>(
    () => ({
      clubs: clubIds.map((id) => ({
        id,
        name: labels[id]?.name ?? id,
        shortName: labels[id]?.shortName ?? labels[id]?.name ?? id,
        ...(labels[id]?.colour ? { colour: labels[id]!.colour } : {}),
      })),
      currentClubId,
      selectClub,
      shownClubIds: resolveShownClubs(clubIds, hidden),
      setShownClubs,
    }),
    [clubIds, labels, currentClubId, selectClub, hidden, setShownClubs],
  );

  if (!loaded) return <p>Loading…</p>;

  return (
    <ClubsContext.Provider value={clubsState}>
      <ClubContext.Provider value={cp}>
        {/* Keyed by club: switching remounts everything below, so no state
            from one club (subscriptions, an admin's "acting as", an open
            dialog) survives into another. */}
        <div key={currentClubId} style={{ display: 'contents' }}>
          {children}
        </div>
      </ClubContext.Provider>
    </ClubsContext.Provider>
  );
}

