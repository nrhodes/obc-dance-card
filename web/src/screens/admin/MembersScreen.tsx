/**
 * Admin: Members (`/admin/members`, plan §14.1, Phase 6b task deliverable 2).
 * Tabs: **Members** (the searchable table + row actions) and **Import CSV**
 * (the pre-existing `MembersImportScreen`, unchanged, just relocated under a
 * tab here instead of being the whole route), and **Waiting to join** (plan
 * §21 B15.1: members' invitations for an admin to approve, with a count).
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MembersImportScreen } from './MembersImportScreen';
import { MembersTable } from './MembersTable';
import { WaitingToJoin } from './WaitingToJoin';
import { useOpenMemberInvitations } from '../../memberInvitations/useOpenMemberInvitations';

type Tab = 'members' | 'waiting' | 'import';

export function MembersScreen() {
  // `?tab=waiting` is where a "waiting to join" notification lands.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(searchParams.get('tab') === 'waiting' ? 'waiting' : 'members');
  // Counted here so the tab says how many need an admin before it is opened.
  const waiting = useOpenMemberInvitations(true).invitations.filter((i) => !i.approvedAt).length;

  return (
    <div className="stack">
      <div className="card">
        <h1>Members</h1>
        <div className="app-nav" role="tablist" aria-label="Members admin">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'members'}
            className={`button ${tab === 'members' ? 'button-primary' : 'button-secondary'}`}
            onClick={() => setTab('members')}
          >
            Members
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'waiting'}
            className={`button ${tab === 'waiting' ? 'button-primary' : 'button-secondary'}`}
            onClick={() => setTab('waiting')}
          >
            Waiting to join{waiting > 0 ? ` (${waiting})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'import'}
            className={`button ${tab === 'import' ? 'button-primary' : 'button-secondary'}`}
            onClick={() => setTab('import')}
          >
            Import CSV
          </button>
        </div>
      </div>

      {tab === 'members' && <MembersTable />}
      {tab === 'waiting' && <WaitingToJoin />}
      {tab === 'import' && <MembersImportScreen />}
    </div>
  );
}
