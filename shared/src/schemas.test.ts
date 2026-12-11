import { describe, expect, it } from 'vitest';
import {
  BroadcastInputSchema,
  ClearSoloStatusInputSchema,
  CreateVisitorInputSchema,
  ImportProgrammeInputSchema,
  MarkNotificationsReadInputSchema,
  RemoveFromTeamInputSchema,
  RequestLoginCodeInputSchema,
  SendInviteInputSchema,
  SeriesCsvRowSchema,
  SetBulkSoloStatusInputSchema,
  SetSoloStatusInputSchema,
  SetSubstituteInputSchema,
  VerifyLoginCodeInputSchema,
  CancelEntryInputSchema,
  SetPasswordInputSchema,
  InviteMemberInputSchema,
  RespondToMemberInvitationInputSchema,
  SetMemberInvitesInputSchema,
} from './schemas.js';

describe('RequestLoginCodeInputSchema', () => {
  it('accepts and normalises a valid email', () => {
    const parsed = RequestLoginCodeInputSchema.parse({ email: '  Jane.DOE@Example.COM ' });
    expect(parsed.email).toBe('jane.doe@example.com');
  });
  it('rejects a non-email string', () => {
    expect(() => RequestLoginCodeInputSchema.parse({ email: 'not-an-email' })).toThrow();
  });
});

describe('VerifyLoginCodeInputSchema', () => {
  it('accepts a 6-digit code', () => {
    expect(() => VerifyLoginCodeInputSchema.parse({ email: 'a@b.com', code: '012345' })).not.toThrow();
  });
  it('rejects a code of the wrong shape', () => {
    expect(() => VerifyLoginCodeInputSchema.parse({ email: 'a@b.com', code: '12345' })).toThrow();
    expect(() => VerifyLoginCodeInputSchema.parse({ email: 'a@b.com', code: 'abcdef' })).toThrow();
  });
});

describe('SendInviteInputSchema', () => {
  it('accepts a session-scoped invite', () => {
    expect(() =>
      SendInviteInputSchema.parse({ clubId: 'orewa', scope: 'session', year: 2027, sessionId: 's1', toMemberId: 'bob' }),
    ).not.toThrow();
  });
  it('accepts a series-scoped invite', () => {
    expect(() =>
      SendInviteInputSchema.parse({ clubId: 'orewa', scope: 'series', year: 2027, seriesId: 'ser1', toMemberId: 'bob' }),
    ).not.toThrow();
  });
  it('rejects a session scope with no sessionId', () => {
    expect(() => SendInviteInputSchema.parse({ clubId: 'orewa', scope: 'session', year: 2027, toMemberId: 'bob' })).toThrow();
  });
  it('rejects a missing year', () => {
    expect(() =>
      SendInviteInputSchema.parse({ clubId: 'orewa', scope: 'session', sessionId: 's1', toMemberId: 'bob' }),
    ).toThrow();
  });
  it('rejects a message over 200 chars', () => {
    expect(() =>
      SendInviteInputSchema.parse({ clubId: 'orewa',         scope: 'session',
        year: 2027,
        sessionId: 's1',
        toMemberId: 'bob',
        message: 'x'.repeat(201),
      }),
    ).toThrow();
  });
  it('rejects a team scope (not accepted by sendInvite)', () => {
    expect(() =>
      SendInviteInputSchema.parse({ clubId: 'orewa', scope: 'team', year: 2027, sessionId: 's1', toMemberId: 'bob' }),
    ).toThrow();
  });
  it('accepts an admin force override', () => {
    expect(() =>
      SendInviteInputSchema.parse({ clubId: 'orewa', scope: 'session', year: 2027, sessionId: 's1', toMemberId: 'bob', force: true }),
    ).not.toThrow();
  });
});

describe('SetSoloStatusInputSchema', () => {
  it('accepts looking_for_partner, available, and unavailable', () => {
    expect(() =>
      SetSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027, sessionId: 's1', status: 'looking_for_partner' }),
    ).not.toThrow();
    expect(() =>
      SetSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027, sessionId: 's1', status: 'available' }),
    ).not.toThrow();
    expect(() =>
      SetSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027, sessionId: 's1', status: 'unavailable' }),
    ).not.toThrow();
  });
  it('rejects other statuses', () => {
    expect(() =>
      SetSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027, sessionId: 's1', status: 'confirmed' }),
    ).toThrow();
  });
  it('rejects a missing year', () => {
    expect(() => SetSoloStatusInputSchema.parse({ clubId: 'orewa', sessionId: 's1', status: 'available' })).toThrow();
  });
});

describe('SetBulkSoloStatusInputSchema', () => {
  it('accepts a minimal filter with just weekdays', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'unavailable', filter: { weekdays: ['monday'] } }),
    ).not.toThrow();
  });
  it('accepts available, unavailable, and clear', () => {
    for (const status of ['available', 'unavailable', 'clear']) {
      expect(() =>
        SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status, filter: { weekdays: ['monday'] } }),
      ).not.toThrow();
    }
  });
  it('accepts fromDate/toDate and onBehalfOfMemberId', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa',         status: 'unavailable',
        filter: { weekdays: ['monday', 'wednesday'], fromDate: '2027-01-01', toDate: '2027-12-31' },
        onBehalfOfMemberId: 'admin1',
      }),
    ).not.toThrow();
  });
  it('rejects more than five weekdays (security review H1 — no unbounded arrays)', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'unavailable', filter: { weekdays: Array(6).fill('monday') } }),
    ).toThrow();
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'unavailable', filter: { weekdays: Array(100_000).fill('monday') } }),
    ).toThrow();
  });

  it('rejects an empty weekdays array', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'unavailable', filter: { weekdays: [] } }),
    ).toThrow();
  });
  it('rejects an unknown status', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'looking_for_partner', filter: { weekdays: ['monday'] } }),
    ).toThrow();
  });
  it('rejects a malformed date', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa',         status: 'available',
        filter: { weekdays: ['monday'], fromDate: '01/01/2027' },
      }),
    ).toThrow();
  });
  it('rejects fromDate after toDate', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa',         status: 'available',
        filter: { weekdays: ['monday'], fromDate: '2027-06-01', toDate: '2027-01-01' },
      }),
    ).toThrow();
  });
  it('rejects an unknown weekday, and accepts a weekend day', () => {
    expect(() =>
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'available', filter: { weekdays: ['someday'] } }),
    ).toThrow();
    expect(
      SetBulkSoloStatusInputSchema.parse({ clubId: 'orewa', status: 'available', filter: { weekdays: ['sunday'] } }).filter
        .weekdays,
    ).toEqual(['sunday']);
  });
});

describe('ClearSoloStatusInputSchema', () => {
  it('accepts year + sessionId with no onBehalfOfMemberId field', () => {
    expect(() => ClearSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027, sessionId: 's1' })).not.toThrow();
  });
  it('accepts an admin force override', () => {
    expect(() => ClearSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027, sessionId: 's1', force: true })).not.toThrow();
  });
  it('rejects a missing sessionId', () => {
    expect(() => ClearSoloStatusInputSchema.parse({ clubId: 'orewa', year: 2027 })).toThrow();
  });
});

describe('SetSubstituteInputSchema', () => {
  it('accepts a member substitute', () => {
    expect(() =>
      SetSubstituteInputSchema.parse({ clubId: 'orewa', entryId: 'e1', substitute: { kind: 'member', memberId: 'x' } }),
    ).not.toThrow();
  });
  it('accepts a visitor substitute', () => {
    expect(() =>
      SetSubstituteInputSchema.parse({ clubId: 'orewa', entryId: 'e1', substitute: { kind: 'visitor', visitorId: 'v1' } }),
    ).not.toThrow();
  });
  it('rejects a substitute missing its id field', () => {
    expect(() =>
      SetSubstituteInputSchema.parse({ clubId: 'orewa', entryId: 'e1', substitute: { kind: 'member' } }),
    ).toThrow();
  });
});

describe('RemoveFromTeamInputSchema', () => {
  it('accepts a member ref', () => {
    expect(() =>
      RemoveFromTeamInputSchema.parse({ clubId: 'orewa', teamId: 't1', ref: { kind: 'member', memberId: 'x' } }),
    ).not.toThrow();
  });
  it('rejects an unknown kind', () => {
    expect(() =>
      RemoveFromTeamInputSchema.parse({ clubId: 'orewa', teamId: 't1', ref: { kind: 'robot', memberId: 'x' } }),
    ).toThrow();
  });
});

describe('CreateVisitorInputSchema', () => {
  it('accepts a name-only visitor', () => {
    expect(() => CreateVisitorInputSchema.parse({ clubId: 'orewa', displayName: 'Jane Visitor' })).not.toThrow();
  });
  it('rejects an empty displayName', () => {
    expect(() => CreateVisitorInputSchema.parse({ clubId: 'orewa', displayName: '' })).toThrow();
  });
  it('rejects an invalid email', () => {
    expect(() => CreateVisitorInputSchema.parse({ clubId: 'orewa', displayName: 'Jane', email: 'nope' })).toThrow();
  });
});

describe('BroadcastInputSchema', () => {
  it('accepts a title/body with no weekdays filter', () => {
    expect(() => BroadcastInputSchema.parse({ clubId: 'orewa', title: 'Hi', body: 'Hello all' })).not.toThrow();
  });
  it('rejects an unknown weekday', () => {
    expect(() =>
      BroadcastInputSchema.parse({ clubId: 'orewa', title: 'Hi', body: 'Hello', weekdays: ['someday'] }),
    ).toThrow();
  });
});

describe('MarkNotificationsReadInputSchema', () => {
  it('accepts a non-empty id list', () => {
    expect(() => MarkNotificationsReadInputSchema.parse({ ids: ['n1', 'n2'] })).not.toThrow();
  });
  it('rejects an empty id list', () => {
    expect(() => MarkNotificationsReadInputSchema.parse({ ids: [] })).toThrow();
  });
});

describe('ImportProgrammeInputSchema', () => {
  it('accepts a well-formed request', () => {
    expect(() =>
      ImportProgrammeInputSchema.parse({ clubId: 'orewa',         year: 2027,
        weekdaysCsv: 'a',
        seriesCsv: 'b',
        singlesCsv: 'c',
      }),
    ).not.toThrow();
  });
  it('rejects an out-of-range year', () => {
    expect(() =>
      ImportProgrammeInputSchema.parse({ clubId: 'orewa',         year: 1900,
        weekdaysCsv: 'a',
        seriesCsv: 'b',
        singlesCsv: 'c',
      }),
    ).toThrow();
  });
});

describe('SeriesCsvRowSchema', () => {
  it('accepts a row without teamMin/teamMax', () => {
    expect(() =>
      SeriesCsvRowSchema.parse({
        weekday: 'monday',
        name: 'Pairs',
        scoring: 'Scr',
        format: 'Pairs',
        bestOfN: '',
        bestOfM: '',
        allowSubstitute: 'yes',
        eligibilityNote: '',
        note: '',
        dates: '2027-01-12',
      }),
    ).not.toThrow();
  });
  it('accepts a Teams row with teamMin/teamMax', () => {
    expect(() =>
      SeriesCsvRowSchema.parse({
        weekday: 'monday',
        name: 'Teams',
        scoring: 'Scr',
        format: 'Teams',
        bestOfN: '',
        bestOfM: '',
        allowSubstitute: 'yes',
        eligibilityNote: '',
        note: '',
        dates: '2027-09-20',
        teamMin: '4',
        teamMax: '6',
      }),
    ).not.toThrow();
  });
});

describe('clubId on club-scoped callables (plan §21 B14, stage 1c)', () => {
  it('is required', () => {
    expect(() => CancelEntryInputSchema.parse({ entryId: 'e1' })).toThrow();
    expect(() => CancelEntryInputSchema.parse({ clubId: 'orewa', entryId: 'e1' })).not.toThrow();
  });

  it('must be a slug — it ends up in a document path', () => {
    for (const bad of ['', '../members', 'Orewa', 'a/b', 'x'.repeat(41), '-leading']) {
      expect(() => CancelEntryInputSchema.parse({ clubId: bad, entryId: 'e1' }), bad).toThrow();
    }
    expect(() => CancelEntryInputSchema.parse({ clubId: 'test-club-2', entryId: 'e1' })).not.toThrow();
  });

  it('is not accepted by person-level callables with strict schemas', () => {
    expect(() => SetPasswordInputSchema.parse({ clubId: 'orewa', password: 'goodpass1' })).toThrow();
  });
});

describe('members invite members (plan §21 B15.1)', () => {
  const base = { clubId: 'orewa', firstName: 'Pat', lastName: 'Partner', email: 'Pat@Example.org' };

  it('an inviter gives a name and an address, and nothing else about the person', () => {
    expect(InviteMemberInputSchema.parse(base).email).toBe('pat@example.org');
    for (const extra of [{ phone: '021 555 0100' }, { grade: 'Open' }, { nzbNumber: '1' }]) {
      expect(() => InviteMemberInputSchema.parse({ ...base, ...extra })).toThrow();
    }
    expect(() => InviteMemberInputSchema.parse({ ...base, book: { year: 2027, sessionId: 's1' } })).not.toThrow();
    expect(() => InviteMemberInputSchema.parse({ ...base, firstName: ' ' })).toThrow();
  });

  it('accepting needs a name, a phone number and a grade; declining needs none of them', () => {
    const answer = { clubId: 'orewa', invitationId: 'i1', ticket: 'a'.repeat(64) };
    expect(() => RespondToMemberInvitationInputSchema.parse({ ...answer, accept: false })).not.toThrow();
    expect(() => RespondToMemberInvitationInputSchema.parse({ ...answer, accept: true })).toThrow();
    expect(() =>
      RespondToMemberInvitationInputSchema.parse({ ...answer, accept: true, firstName: 'Pat', lastName: 'Partner', grade: 'Unknown' }),
    ).toThrow();
    expect(() =>
      RespondToMemberInvitationInputSchema.parse({ ...answer, accept: true, firstName: 'Pat', lastName: 'Partner', grade: 'Unknown', phone: ' ' }),
    ).toThrow();
    expect(() =>
      RespondToMemberInvitationInputSchema.parse({
        ...answer, accept: true, firstName: 'Pat', lastName: 'Partner', grade: 'Unknown', phone: '021 555 0100',
      }),
    ).not.toThrow();
  });

  it('a ticket is 64 hex characters and an NZ Bridge number is digits', () => {
    const answer = { clubId: 'orewa', invitationId: 'i1', accept: false };
    for (const bad of ['', 'abc', 'g'.repeat(64), 'A'.repeat(64)]) {
      expect(() => RespondToMemberInvitationInputSchema.parse({ ...answer, ticket: bad }), bad).toThrow();
    }
    expect(() => RespondToMemberInvitationInputSchema.parse({ ...answer, nzbNumber: '31684' })).not.toThrow();
    expect(() => RespondToMemberInvitationInputSchema.parse({ ...answer, nzbNumber: 'NZ31684' })).toThrow();
  });

  it('the club setting is off or approval', () => {
    expect(() => SetMemberInvitesInputSchema.parse({ clubId: 'orewa', mode: 'approval' })).not.toThrow();
    expect(() => SetMemberInvitesInputSchema.parse({ clubId: 'orewa', mode: 'open' })).toThrow();
  });
});
