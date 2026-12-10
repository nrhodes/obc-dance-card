import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InviteMemberDialog } from './InviteMemberDialog';

const inviteMemberMock = vi.fn();
vi.mock('../api', () => ({ inviteMember: (...args: unknown[]) => inviteMemberMock(...args) }));
vi.mock('../firebase', () => ({ toAppError: (err: unknown) => err }));

afterEach(() => inviteMemberMock.mockReset());

const session = { year: 2027, sessionId: 's1', label: 'Monday 11 January 2027' };

async function fillAndSend(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email address'), 'pat@example.org');
  await user.click(screen.getByRole('button', { name: 'Send invite' }));
}

describe('InviteMemberDialog from a session (plan B15.1)', () => {
  it('books the person as a partner for the session unless unticked', async () => {
    inviteMemberMock.mockResolvedValue({ outcome: 'sent', booking: { booked: true } });
    const user = userEvent.setup();
    render(<InviteMemberDialog session={session} initialName="Pat Jones" onClose={() => {}} />);
    expect(screen.getByLabelText('Book them as my partner for Monday 11 January 2027')).toBeTruthy();
    await fillAndSend(user);
    expect(inviteMemberMock).toHaveBeenCalledWith({
      firstName: 'Pat',
      lastName: 'Jones',
      email: 'pat@example.org',
      book: { year: 2027, sessionId: 's1' },
    });
    expect(await screen.findByText('Invitation sent to Pat Jones. Pat Jones is booked as your partner.')).toBeTruthy();
  });

  it('sends the invitation alone when the box is unticked', async () => {
    inviteMemberMock.mockResolvedValue({ outcome: 'sent' });
    const user = userEvent.setup();
    render(<InviteMemberDialog session={session} initialName="Pat Jones" onClose={() => {}} />);
    await user.click(screen.getByLabelText('Book them as my partner for Monday 11 January 2027'));
    await fillAndSend(user);
    expect(inviteMemberMock).toHaveBeenCalledWith({ firstName: 'Pat', lastName: 'Jones', email: 'pat@example.org' });
  });

  it('says why when the invitation went but the booking did not', async () => {
    inviteMemberMock.mockResolvedValue({ outcome: 'sent', booking: { booked: false, reason: 'You are already booked for this session.' } });
    const user = userEvent.setup();
    render(<InviteMemberDialog session={session} initialName="Pat Jones" onClose={() => {}} />);
    await fillAndSend(user);
    expect(
      await screen.findByText(
        'Invitation sent to Pat Jones. They were not booked as your partner: You are already booked for this session.',
      ),
    ).toBeTruthy();
  });
});
