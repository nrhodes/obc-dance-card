/**
 * Notifications feed (`/notifications`, plan Phase 3b task, deliverable 4,
 * §11). Newest 50 notifications; unread ones are styled distinctly; tapping
 * one marks it read (a direct Firestore write, `notifications/markRead.ts`) and follows its `data` deep
 * link (`sessionId` + `year` → the session page; `inviteId` → Invites; an
 * invitation to join the club → where it is dealt with, plan §21 B15.1).
 * "Mark all read" marks every currently-unread one in the same way.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Notification } from '@obc/shared';
import { useNotifications } from '../notifications/useNotifications';
import { markNotificationsRead } from '../notifications/markRead';
import { formatDateTimeNZ } from '../lib/format';
import { SubscriptionError } from '../components/SubscriptionError';
import { useClubs } from '../club/useClub';

function deepLinkFor(notification: Notification): string | null {
  // Someone invited to join the club: admins go to where they approve, the
  // member who invited them to where their invitations are listed.
  switch (notification.type) {
    case 'member_invitation_waiting':
      return '/admin/members?tab=waiting';
    case 'member_reactivation_requested':
      return '/admin/members';
    case 'member_invitation_joined':
    case 'member_invitation_closed':
      return '/members';
    default:
      break;
  }
  const { sessionId, year, inviteId } = notification.data;
  if (sessionId && year) return `/session/${year}/${sessionId}`;
  if (inviteId) return '/invites';
  return null;
}

export function NotificationsScreen() {
  const { notifications, unreadCount, loading, error } = useNotifications();
  const navigate = useNavigate();
  const { clubs, currentClubId, selectClub } = useClubs();
  const [marking, setMarking] = useState(false);

  function handleOpen(notification: Notification) {
    if (!notification.read) {
      // Fire and forget: the local write reaches the listener at once, and a
      // failure (offline, rules) leaves the dot in place for next time.
      void markNotificationsRead([notification.id]).catch(() => undefined);
    }
    const link = deepLinkFor(notification);
    if (!link) return;
    // Someone in two clubs: the notification is about ONE of them, and the
    // page it opens shows whichever club is in view. Without switching, an
    // admin told "someone is waiting to join" landed on the other club's
    // empty list (Neil, 2026-12-12).
    const clubId = notification.data.clubId;
    if (clubId && clubId !== currentClubId && clubs.some((c) => c.id === clubId)) selectClub(clubId);
    navigate(link);
  }

  async function handleMarkAllRead() {
    const ids = notifications.filter((n) => !n.read).map((n) => n.id);
    if (ids.length === 0) return;
    setMarking(true);
    try {
      await markNotificationsRead(ids);
    } catch {
      // The dots stay; the member can try again.
    } finally {
      setMarking(false);
    }
  }

  return (
    <div className="stack">
      <div className="card">
        <h1>Notifications</h1>
        <button
          type="button"
          className="button button-secondary"
          disabled={unreadCount === 0 || marking}
          onClick={() => void handleMarkAllRead()}
        >
          {marking ? 'Marking…' : 'Mark all read'}
        </button>
      </div>

      <div className="card">
        {error && <SubscriptionError resource="notifications" />}
        {loading && <p>Loading…</p>}
        {!loading && notifications.length === 0 && <p className="muted">Nothing here yet.</p>}
        {!loading &&
          notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              className={`notification-item${n.read ? '' : ' notification-item-unread'}`}
              onClick={() => void handleOpen(n)}
            >
              <strong>{n.title}</strong>
              <p>{n.body}</p>
              <p className="muted">{formatDateTimeNZ(n.createdAt)}</p>
            </button>
          ))}
      </div>
    </div>
  );
}
