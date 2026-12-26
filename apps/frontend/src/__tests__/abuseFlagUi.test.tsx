import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { FlagUserModal } from '../components/users/FlagUserModal';
import { UserTable } from '../components/users/UserTable';
import { User } from '@safora/shared-types';

const sampleUsers: User[] = [
  { id: 1, name: 'Current Mod', email: 'mod@test.local', role: 'moderator', isActive: true },
  { id: 2, name: 'Reported Citizen', email: 'citizen@test.local', role: 'user', isActive: true },
];

describe('Phase 0 — Abuse Flag UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows Flag button for non-self users and hides it for self', () => {
    const onFlagUser = vi.fn();
    render(
      <BrowserRouter>
        <UserTable
          users={sampleUsers}
          isLoading={false}
          actionLoadingId={null}
          canManageUsers={false}
          canFlagUsers={true}
          currentUserId={1}
          onViewUser={vi.fn()}
          onOpenRoleModal={vi.fn()}
          onToggleStatus={vi.fn()}
          onFlagUser={onFlagUser}
          getRoleBadgeVariant={() => 'neutral'}
          currentPage={1}
          totalPages={1}
          totalUsers={2}
          pageSize={25}
          onPageChange={vi.fn()}
          onPageSizeChange={vi.fn()}
        />
      </BrowserRouter>
    );

    expect(screen.queryByRole('button', { name: 'Flag Current Mod' })).toBeNull();
    const flagBtn = screen.getByRole('button', { name: 'Flag Reported Citizen' });
    fireEvent.click(flagBtn);
    expect(onFlagUser).toHaveBeenCalledWith(sampleUsers[1]);
  });

  it('validates reason length and parses comma-separated evidence report IDs in FlagUserModal', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <FlagUserModal
        user={sampleUsers[1]}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        isSubmitting={false}
      />
    );

    expect(
      screen.getByText(/Flagging notifies an administrator — it does not suspend the account automatically/i)
    ).toBeDefined();

    const reasonInput = screen.getByLabelText(/Reason for Flagging/i);
    fireEvent.change(reasonInput, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: /Submit Flag/i }));

    expect(await screen.findByText(/at least 5 characters/i)).toBeDefined();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(reasonInput, { target: { value: 'Repeated fabricated hazard reports' } });
    fireEvent.change(screen.getByLabelText(/Evidence Report IDs/i), {
      target: { value: '12, 18, 12' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Flag/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        flaggedUserId: 2,
        reason: 'Repeated fabricated hazard reports',
        evidenceReportIds: [12, 18],
      });
    });
  });

  it('displays server error inline when FlagUserModal submit rejects', async () => {
    const onSubmit = vi.fn().mockRejectedValue({
      response: { data: { message: 'Abuse flag endpoint unavailable' } },
    });
    render(
      <FlagUserModal
        user={sampleUsers[1]}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        isSubmitting={false}
      />
    );

    fireEvent.change(screen.getByLabelText(/Reason for Flagging/i), {
      target: { value: 'Suspicious spam activity on campus' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Flag/i }));

    expect(await screen.findByText('Abuse flag endpoint unavailable')).toBeDefined();
  });
});
