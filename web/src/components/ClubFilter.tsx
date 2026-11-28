/**
 * "Clubs shown": which of the person's clubs My card and Calendar merge
 * (plan §21 B14.6). Offered only to someone in more than one club.
 *
 * It is changed rarely, so on the page it is one line — "Clubs shown: All",
 * or the shown clubs' short names — that opens a dialog of checkboxes. The
 * choice is saved on the person's account and shared by both screens and
 * every device, so a club someone belongs to but rarely plays at can be left
 * out for good; it stays reachable through the club switcher in the header.
 * At least one club must stay ticked.
 */
import { useState, type FormEvent } from 'react';
import type { ClubId } from '@obc/shared';
import { describeShownClubs } from '../club/clubChoice';
import type { ClubChoice } from '../club/ClubContext';
import { useClubs } from '../club/useClub';
import { Dialog } from './Dialog';

export function ClubFilter() {
  const { clubs, shownClubIds, setShownClubs } = useClubs();
  const [open, setOpen] = useState(false);
  if (clubs.length < 2) return null;

  return (
    // A div, not a paragraph: the dialog it opens is rendered inside it.
    <div className="club-filter">
      Clubs shown:{' '}
      <button
        type="button"
        className="button button-link club-filter-button"
        aria-haspopup="dialog"
        aria-label={`Clubs shown: ${describeShownClubs(clubs, shownClubIds)}. Change`}
        onClick={() => setOpen(true)}
      >
        {describeShownClubs(clubs, shownClubIds)}
      </button>
      {open && (
        <ClubFilterDialog
          clubs={clubs}
          shownClubIds={shownClubIds}
          onClose={() => setOpen(false)}
          onSave={(shown) => {
            setShownClubs(shown);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

function ClubFilterDialog({
  clubs,
  shownClubIds,
  onClose,
  onSave,
}: {
  clubs: ClubChoice[];
  shownClubIds: ClubId[];
  onClose: () => void;
  onSave: (shown: ClubId[]) => void;
}) {
  const [ticked, setTicked] = useState<ClubId[]>(shownClubIds);
  const onlyOneTicked = ticked.length === 1;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (ticked.length === 0) return;
    onSave(clubs.map((c) => c.id).filter((id) => ticked.includes(id)));
  }

  return (
    <Dialog title="Clubs shown" onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <fieldset className="fieldset-plain">
          <legend>Show sessions at</legend>
          {clubs.map((club) => {
            const checked = ticked.includes(club.id);
            const id = `club-filter-${club.id}`;
            return (
              <label key={club.id} htmlFor={id} className="checkbox-field">
                <input
                  id={id}
                  type="checkbox"
                  checked={checked}
                  // The last ticked club cannot be unticked: none shown is not allowed.
                  disabled={checked && onlyOneTicked}
                  onChange={(e) =>
                    setTicked((prev) => (e.target.checked ? [...prev, club.id] : prev.filter((x) => x !== club.id)))
                  }
                />
                {club.name}
              </label>
            );
          })}
        </fieldset>
        <p className="muted">
          This applies to My card and the Calendar, on all your devices. At least one club stays shown. A club you leave
          out is still there under the club name at the top of the page.
        </p>
        <div className="actions-row">
          <button type="submit" className="button button-primary">
            Save
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
