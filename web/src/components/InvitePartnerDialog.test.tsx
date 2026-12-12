import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InvitePartnerDialog } from './InvitePartnerDialog';

function renderDialog(onInviteNewMember?: (typed: string) => void) {
  render(
    <InvitePartnerDialog
      members={[]}
      selfId="me"
      excludeMemberIds={[]}
      busy={false}
      onClose={() => {}}
      onSubmit={() => {}}
      onInviteNewMember={onInviteNewMember}
    />,
  );
}

describe('InvitePartnerDialog: someone who is not a member yet (plan B15.1)', () => {
  it('offers to invite them to join when the search finds nobody', async () => {
    const onInvite = vi.fn();
    const user = userEvent.setup();
    renderDialog(onInvite);
    expect(screen.queryByRole('button', { name: 'Invite them to join' })).toBeNull();
    await user.type(screen.getByLabelText('Search members'), 'Pat Jones');
    await user.click(screen.getByRole('button', { name: 'Invite them to join' }));
    expect(onInvite).toHaveBeenCalledWith('Pat Jones');
  });

  it('offers nothing where the club has not turned invitations on', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByLabelText('Search members'), 'Pat Jones');
    expect(screen.queryByRole('button', { name: 'Invite them to join' })).toBeNull();
  });

  it('lists someone the member has invited, and books with them straight away', async () => {
    const onBook = vi.fn();
    const user = userEvent.setup();
    render(
      <InvitePartnerDialog
        members={[]}
        selfId="me"
        excludeMemberIds={[]}
        busy={false}
        onClose={() => {}}
        onSubmit={() => {}}
        onInviteNewMember={() => {}}
        invited={[
          {
            id: 'v1',
            displayName: 'Joe Bloggs',
            createdByMemberId: 'me',
            courtesyEmails: false,
            invitedToJoin: true,
            lastUsedAt: '2026-12-01T00:00:00.000Z',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ]}
        onBookInvited={onBook}
      />,
    );
    await user.type(screen.getByLabelText('Search members'), 'joe');
    expect(screen.queryByRole('button', { name: 'Invite them to join' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Joe Bloggs/ }));
    expect(screen.getByText(/hasn't joined yet, so this is booked straight away/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Book' }));
    expect(onBook).toHaveBeenCalledWith('v1');
  });
});
