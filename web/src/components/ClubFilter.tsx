/**
 * "Clubs shown": which of the person's clubs My card and Calendar merge
 * (plan §21 B14.6). Offered only to someone in more than one club. The
 * choice is saved on the person's account and shared by both screens and
 * every device, so a club
 * someone belongs to but rarely plays at can be left out for good — it
 * stays reachable through the club switcher in the header.
 */
import { useClubs } from '../club/useClub';

export function ClubFilter() {
  const { clubs, shownClubIds, setClubShown } = useClubs();
  if (clubs.length < 2) return null;
  const onlyOneShown = shownClubIds.length === 1;

  return (
    <fieldset className="club-filter">
      <legend>Clubs shown</legend>
      <div className="club-filter-options">
        {clubs.map((club) => {
          const shown = shownClubIds.includes(club.id);
          const id = `club-filter-${club.id}`;
          return (
            <label key={club.id} htmlFor={id} className="checkbox-field club-filter-option">
              <input
                id={id}
                type="checkbox"
                checked={shown}
                // At least one club stays shown.
                disabled={shown && onlyOneShown}
                onChange={(e) => setClubShown(club.id, e.target.checked)}
              />
              {club.name}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
