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
});
