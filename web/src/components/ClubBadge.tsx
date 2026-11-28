/**
 * Which club an item belongs to, shown beside it in the merged views (plan
 * §21 B14.6). The club's short name is always there as text; its colour, if
 * it has one, is only an accent (never colour alone, WCAG 1.4.1).
 */
import type { ClubChoice } from '../club/ClubContext';

export function ClubBadge({ club }: { club: ClubChoice }) {
  return (
    <span className="club-badge" title={club.name} style={club.colour ? { borderColor: club.colour } : undefined}>
      <span className="sr-only">at </span>
      {club.shortName}
    </span>
  );
}
