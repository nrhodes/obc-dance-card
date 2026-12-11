/**
 * `/privacy` (plan §8.1 "Privacy law (NZ Privacy Act 2020)", Phase 7b task
 * deliverable H). Public — reachable signed out (linked from the sign-in
 * screen's footer) as well as from Profile, so a prospective or departing
 * member can read it without an account. Deliberately plain language, no
 * legalese, kept under 400 words: mirrors what's actually stored (plan §5),
 * who can see what (plan §2 Visibility), and retention/erasure
 * (`docs/ops-runbook.md` "Member erasure").
 */
import { PRODUCT_NAME, SUPPORT_EMAIL } from '@obc/shared';
import { useClubs } from '../club/useClub';

export function PrivacyScreen() {
  // Signed out there is no club to name (the page is public).
  const { clubs, currentClubId } = useClubs();
  const clubName = clubs.find((c) => c.id === currentClubId)?.name ?? 'your bridge club';
  return (
    <div className="card">
      <h1>Privacy</h1>
      <p>
        This app is used by {clubName} to organise dance-card partners for club sessions. This
        page explains, in plain language, what we store and who can see it.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>
          Your name, phone number, and playing grade—the same as the printed member booklet.
        </li>
        <li>Your email address, used only to sign you in and to send you notifications.</li>
        <li>Your dance card: who you&apos;re playing with, and any note you add to an invite.</li>
        <li>
          Any visitor (a non-member partner) you add—their name, and their email or phone if you
          choose to give them.
        </li>
      </ul>

      <h2>Who can see what</h2>
      <ul>
        <li>
          Other active members can see your name, grade, and phone number, and who is playing in
          each session.
        </li>
        <li>
          Your email address and the devices you&apos;ve registered for notifications are private to
          you and to club admins.
        </li>
        <li>
          A visitor&apos;s email or phone is visible only to you (the member who added them) and to
          admins.
        </li>
        <li>
          Club admins can see everything, to help run the club and troubleshoot problems; every
          action an admin takes on your behalf is logged and you&apos;re notified of it.
        </li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        We keep your details while you&apos;re an active member. If you leave the club, your account
        is deactivated (not deleted) so your past dance-card history stays consistent for other
        members&apos; records; after a waiting period an admin can permanently erase your personal
        details on request. Visitor details are removed automatically if unused for 18 months. A
        record of admin actions is kept for 2 years for accountability.
      </p>

      <h2>Invitations to join</h2>
      <p>
        Where a club allows it, a member can invite someone to join by giving that person&apos;s name
        and email address. We send the person one email saying who invited them. They become a
        member only if they accept and a club admin confirms them; until then they have no account
        and can see nothing. What they tell the club when accepting (phone, grade, NZ Bridge
        number) goes to the club&apos;s admins, not to the member who invited them. An invitation
        that isn&apos;t answered lapses after 30 days, and 30 days after any invitation ends the
        name and email address are removed from it. Anyone invited can ask not to be emailed
        invitations again.
      </p>

      <h2>Who handles it for us</h2>
      <p>
        Your details are stored with Google (Firebase). Emails are delivered by Postmark, which
        sees the address and the message it is delivering. Both keep data outside New Zealand.
        We don&apos;t track whether you open an email.
      </p>

      <h2>Your choices</h2>
      <p>
        You can update your phone number and notification preferences any time in Profile. To have
        your personal details erased, or if you have any question about this page, contact the club. For help with
        {' '}{PRODUCT_NAME} itself, write to {SUPPORT_EMAIL}.
      </p>
    </div>
  );
}
