import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useGroups } from '@/contexts/GroupsContext';
import { getUserDisplayNames } from '@/services/userProfileService';
import { sendTelemetry } from '@/services/usageBeacon';
// From bandApiError, not groupService: groupService reaches ../firebase, which
// throws auth/invalid-api-key under vitest on CI when un-mocked.
import { ALREADY_MEMBER_ERROR } from '@/services/bandApiError';
import { Modal } from './Modal';
import { BandQRModal } from './BandQRModal';
import { ConfirmDialog } from './ConfirmDialog';
import { Toast, type ToastTone } from './ui/Toast';
import { TOAST_DOCK } from './ui/toastDock';
import { memberBadge, isBandOwner, leaveBlockedReason } from '@/services/bandOwnershipLogic';
import { BAND_ACTIONS_COPY, disbandConfirmText, memberRowActions, shouldCloseDeleteDialog, timedOutAs } from './bandActionsLogic';
import { GROUPS_SECTION_COPY, groupsSectionView } from './groupsSectionLogic';
import { BAND_CODE_COPY, bandInviteText, displayBandCode } from './bandCodeLogic';
import { useCopyFeedback } from '@/hooks/useCopyFeedback';
import copyFeedback from '@/content/copyFeedback.json';
import type { Group, GroupMember } from '@/types/group';

// #1094: the keys the copy feedback tells its controls apart by.
const codeKey = (groupId: string) => `code:${groupId}`;
const inviteKey = (groupId: string) => `invite:${groupId}`;
const CREATED_CODE_KEY = 'created-code';
const MEMBERS_CODE_KEY = 'members-code';

// How long a toast (a preflight error, a blocked leave) stays up.
const TOAST_MS = 4000;

export function GroupsSection({ showHeading = true }: { showHeading?: boolean } = {}) {
  const { user } = useAuth();
  const { groups, loading, refreshing, loaded, error, refreshGroups, createGroup, joinGroup, leaveGroup, disbandGroup, evictMember, transferOwnership, getMembers, getUnsharePreview } = useGroups();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [viewingMembers, setViewingMembers] = useState<{ group: Group; members: GroupMember[]; displayNames: Map<string, string> } | null>(null);
  const [showingQR, setShowingQR] = useState<Group | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState<string | null>(null);
  // #1094: which copy control (a row's code, a row's invite) just copied.
  const { copiedKey, copy: copyToClipboard } = useCopyFeedback();
  // #818 ruling 1: the row whose Delete or Leave is waiting on a preflight
  // call. Its button reads "Checking…" and is disabled until the call settles.
  const [checking, setChecking] = useState<string | null>(null);
  // #818 ruling 2: the disband confirmation, once both preflight calls have
  // answered. The body is the authoritative preview text.
  const [disbandConfirm, setDisbandConfirm] = useState<{ group: Group; body: string } | null>(null);
  // The Delete button that opened the confirmation. A control that is
  // disabled while focused loses focus to the body (the HTML focus fixup;
  // Chromium does it), so the dialog's own focus-back finds nothing to
  // return to; this puts it back on the row's Delete when the dialog closes.
  const disbandOpener = useRef<HTMLElement | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: ToastTone } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (text: string, tone: ToastTone = 'danger') => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ text, tone });
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  };
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  // #829: a delete that timed out but went through leaves the dialog over a
  // band the refetch has dropped; close it and say so.
  const disbandOpenId = disbandConfirm?.group.id ?? null;
  const bandGone = shouldCloseDeleteDialog({ openId: disbandOpenId, loaded, refreshing, error, groups });
  useEffect(() => {
    if (!bandGone) return;
    setDisbandConfirm(null);
    disbandOpener.current = null;
    showToast(BAND_ACTIONS_COPY.deleted, 'ink');
  }, [bandGone]);

  const handleViewMembers = async (group: Group) => {
    try {
      const members = await getMembers(group.id);
      const userIds = members.map(m => m.userId);
      const displayNames = await getUserDisplayNames(userIds);
      setViewingMembers({ group, members, displayNames });
    } catch (err) {
      console.error('Failed to load members:', err);
    }
  };

  const handleLeave = async (groupId: string) => {
    if (checking) return;
    // Held through the leave itself as well as the member check, so a second
    // tap cannot leave twice (the second attempt would fail after a success).
    setChecking(groupId);
    try {
      const group = groups.find((g) => g.id === groupId);
      if (group && user) {
        const reason = leaveBlockedReason(group, await getMembers(groupId), user.uid);
        if (reason) {
          showToast(reason, 'ink');
          setLeaveConfirm(null);
          return;
        }
      }
      await leaveGroup(groupId);
      setLeaveConfirm(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : BAND_ACTIONS_COPY.leaveFailed);
    } finally {
      setChecking(null);
    }
  };

  // The preflight only: the delete itself runs from the dialog's confirm.
  const handleDisband = async (groupId: string) => {
    const group = groups.find((g) => g.id === groupId);
    if (!group || checking) return;
    disbandOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChecking(groupId);
    try {
      const members = await getMembers(groupId);
      const preview = await getUnsharePreview(groupId);
      setDisbandConfirm({ group, body: disbandConfirmText(group.name, members.length, preview) });
    } catch (err) {
      showToast(err instanceof Error ? err.message : BAND_ACTIONS_COPY.deleteFailed);
    } finally {
      setChecking(null);
    }
  };

  // These reject into the members modal's confirmation dialog, which shows
  // the message; nothing here alerts. A timeout (#822) shows its own line.
  const handleEvict = async (uid: string) => {
    if (!viewingMembers) return;
    try {
      await evictMember(viewingMembers.group.id, uid);
    } catch (err) {
      throw timedOutAs(err, BAND_ACTIONS_COPY.removeTimedOut);
    }
    await handleViewMembers(viewingMembers.group);
  };

  const handleTransfer = async (uid: string) => {
    if (!viewingMembers) return;
    try {
      await transferOwnership(viewingMembers.group.id, uid);
    } catch (err) {
      throw timedOutAs(err, BAND_ACTIONS_COPY.transferTimedOut);
    }
    await handleViewMembers({ ...viewingMembers.group, ownerId: uid });
  };

  const handleInvite = (group: Group) => {
    void copyToClipboard(inviteKey(group.id), bandInviteText(group.name, group.code, window.location.origin));
  };

  const view = groupsSectionView({ loading, loaded, hasGroups: groups.length > 0 });

  return (
    <div className="space-y-3">
      {showHeading && (
        <h3 className="text-sm font-medium text-ink-muted uppercase tracking-wide">Bands</h3>
      )}

      {/* #818 ruling 3: a refetch of a loaded list says so in one quiet line;
          the list underneath stays exactly as it was. */}
      {refreshing && (
        <p className="text-xs text-ink-muted">{GROUPS_SECTION_COPY.updating}</p>
      )}

      {view === 'loading' ? (
        <div className="animate-pulse bg-surface rounded-none h-12"></div>
      ) : view === 'error' ? (
        <div className="p-4 bg-danger-tint border border-danger-line rounded-none text-center">
          <p className="text-danger text-sm mb-3">{error ?? 'Failed to load bands'}</p>
          <button
            onClick={() => refreshGroups()}
            className="px-4 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none text-sm font-medium transition-colors"
          >
            Retry
          </button>
        </div>
      ) : view === 'empty' ? (
        <div className="p-4 bg-surface rounded-none border-2 border-line text-center">
          <p className="text-ink-muted mb-3">You're not in any bands yet</p>
          <div className="flex gap-2 justify-center">
            <button
              onClick={() => setShowCreateModal(true)}
              className="px-4 py-2 bg-accent-strong hover:bg-accent-press text-on-accent rounded-none text-sm font-medium transition-colors"
            >
              Create Band
            </button>
            <button
              onClick={() => setShowJoinModal(true)}
              className="px-4 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none text-sm font-medium transition-colors"
            >
              Join Band
            </button>
          </div>
        </div>
      ) : (
        <>
          {error && (
            <div className="p-3 bg-danger-tint border border-danger-line text-danger text-sm">
              {error}
            </div>
          )}

          {groups.map((group) => (
            <div
              key={group.id}
              className="p-3 bg-surface rounded-none border-2 border-line"
            >
              <div className="flex items-center justify-between">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-ink-strong truncate">{group.name}</p>
                  <button
                    onClick={() => void copyToClipboard(codeKey(group.id), group.code)}
                    className={`text-xs hover:text-ink-hover font-mono ${copiedKey === codeKey(group.id) ? 'text-live' : 'text-ink-muted'}`}
                    title={copyFeedback.clickToCopy}
                  >
                    {copiedKey === codeKey(group.id) ? copyFeedback.copied : displayBandCode(group.code)}
                  </button>
                </div>
                <div className="flex items-center gap-2 ml-2">
                  <button
                    onClick={() => setShowingQR(group)}
                    className="p-2 text-ink-muted hover:text-accent transition-colors"
                    title="Show join QR code"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h6v6H3V3zm2 2v2h2V5H5zm-2 8h6v6H3v-6zm2 2v2h2v-2H5zm8-12h6v6h-6V3zm2 2v2h2V5h-2zM13 13h2v2h-2v-2zm0 4h2v2h-2v-2zm4-4h2v2h-2v-2zm0 4h2v2h-2v-2z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => handleInvite(group)}
                    className={`p-2 transition-colors ${copiedKey === inviteKey(group.id) ? 'text-live' : 'text-ink-muted hover:text-accent'}`}
                    title={copiedKey === inviteKey(group.id) ? copyFeedback.copied : 'Copy invite link'}
                  >
                    {copiedKey === inviteKey(group.id) ? (
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                      </svg>
                    )}
                  </button>
                  <button
                    onClick={() => handleViewMembers(group)}
                    className="p-2 text-ink-muted hover:text-ink-strong transition-colors"
                    title="View members"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
                    </svg>
                  </button>
                  {leaveConfirm === group.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleLeave(group.id)}
                        disabled={checking === group.id}
                        className="px-2 py-1 text-xs bg-danger-strong hover:bg-danger-press text-on-accent rounded disabled:opacity-50"
                      >
                        {checking === group.id ? BAND_ACTIONS_COPY.checking : 'Leave'}
                      </button>
                      <button
                        onClick={() => setLeaveConfirm(null)}
                        className="px-2 py-1 text-xs bg-surface-raised hover:bg-surface-active text-ink-strong rounded"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => setLeaveConfirm(group.id)}
                        className="p-2 text-ink-muted hover:text-orange-400 transition-colors"
                        title="Leave band"
                      >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                        </svg>
                      </button>
                      {isBandOwner(group, user?.uid) && (
                        <button
                          onClick={() => handleDisband(group.id)}
                          disabled={checking === group.id}
                          className="min-h-[44px] px-2 text-xs text-ink-muted hover:text-danger transition-colors disabled:opacity-50"
                          title="Delete band"
                        >
                          {checking === group.id ? BAND_ACTIONS_COPY.checking : 'Delete'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}

          <div className="flex gap-2">
            <button
              onClick={() => setShowCreateModal(true)}
              className="flex-1 py-2 bg-surface hover:bg-surface-raised text-ink-strong rounded-none border-2 border-line text-sm transition-colors"
            >
              Create Band
            </button>
            <button
              onClick={() => setShowJoinModal(true)}
              className="flex-1 py-2 bg-surface hover:bg-surface-raised text-ink-strong rounded-none border-2 border-line text-sm transition-colors"
            >
              Join Band
            </button>
          </div>
        </>
      )}

      {showCreateModal && (
        <CreateGroupModal
          onClose={() => setShowCreateModal(false)}
          onCreate={createGroup}
        />
      )}

      {showJoinModal && (
        <JoinGroupModal
          onClose={() => setShowJoinModal(false)}
          onJoin={joinGroup}
        />
      )}

      {viewingMembers && (
        <MembersModal
          group={viewingMembers.group}
          members={viewingMembers.members}
          displayNames={viewingMembers.displayNames}
          currentUid={user?.uid ?? ''}
          onEvict={handleEvict}
          onTransfer={handleTransfer}
          onClose={() => setViewingMembers(null)}
        />
      )}

      {showingQR && (
        <BandQRModal group={showingQR} onClose={() => setShowingQR(null)} />
      )}

      {disbandConfirm && (
        <ConfirmDialog
          title={BAND_ACTIONS_COPY.deleteTitle}
          body={disbandConfirm.body}
          confirmLabel={BAND_ACTIONS_COPY.deleteConfirm}
          danger
          errorFallback={BAND_ACTIONS_COPY.deleteFailed}
          onConfirm={async () => {
            try {
              await disbandGroup(disbandConfirm.group.id);
            } catch (err) {
              // #822: the context is already refetching the list under the
              // dialog; the line says so, and the confirm is usable again.
              throw timedOutAs(err, BAND_ACTIONS_COPY.deleteTimedOut);
            }
          }}
          onClose={() => {
            setDisbandConfirm(null);
            const opener = disbandOpener.current;
            disbandOpener.current = null;
            // Focused before the dialog unmounts, so its own focus-back (which
            // only restores when focus stayed with the dialog) leaves this be.
            if (opener && document.contains(opener)) opener.focus();
          }}
        />
      )}

      {toast && (
        <div className={`${TOAST_DOCK} z-[70]`}>
          <Toast tone={toast.tone}>{toast.text}</Toast>
        </div>
      )}
    </div>
  );
}

// --- Shared shell for this file's three sub-modals ---
//
// #416/#417: the three modals below are all opened from inside the Bands sheet
// and were all bare `fixed inset-0 … z-50` divs with no dialog role and no
// Escape of their own — so one Escape fell through to the sheet's listener and
// closed the sheet underneath. This shell is where they get their dialog
// semantics and their place on the modal stack (which now owns Escape, and
// dispatches it to the innermost dialog only). Markup is the three headers'
// markup, unchanged apart from the heading id and the X button's accessible
// name.
function SubModal({
  title,
  onClose,
  panelClass = '',
  children,
}: {
  title: React.ReactNode;
  onClose: () => void;
  /** Extra classes for the panel — MembersModal is the one that scrolls. */
  panelClass?: string;
  children: React.ReactNode;
}) {
  const titleId = useId();

  return (
    <Modal
      onClose={onClose}
      titleId={titleId}
      closeOnBackdropClick={false}
      backdropClassName="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50"
      panelClassName={`bg-panel-raised rounded-none max-w-md w-full ${panelClass}`}
    >
      <div className="p-4 border-b border-line flex items-center justify-between">
        <h2 id={titleId} className="text-lg font-semibold text-ink-strong">{title}</h2>
        <button onClick={onClose} aria-label="Close" className="text-ink-muted hover:text-ink-strong p-1">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      {children}
    </Modal>
  );
}

// --- Create Group Modal ---

interface CreateGroupModalProps {
  onClose: () => void;
  onCreate: (name: string) => Promise<Group>;
}

function CreateGroupModal({ onClose, onCreate }: CreateGroupModalProps) {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdGroup, setCreatedGroup] = useState<Group | null>(null);

  const handleCreate = async () => {
    if (!name.trim()) return;

    try {
      setCreating(true);
      setError(null);
      const group = await onCreate(name.trim());
      setCreatedGroup(group);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create band');
    } finally {
      setCreating(false);
    }
  };

  const { copiedKey, copy: copyToClipboard } = useCopyFeedback();
  const copyCode = () => {
    if (createdGroup) void copyToClipboard(CREATED_CODE_KEY, createdGroup.code);
  };

  return (
    <SubModal title={createdGroup ? 'Band Created' : 'Create Band'} onClose={onClose}>
        <div className="p-4">
          {createdGroup ? (
            <div className="text-center space-y-4">
              <p className="text-ink-strong">
                <span className="font-medium">{createdGroup.name}</span> is ready!
              </p>
              <div className="p-3 bg-surface rounded-none border-2 border-line">
                <p className="text-xs text-ink-muted mb-1">Share this code with your band:</p>
                <button
                  onClick={copyCode}
                  className="text-lg font-mono text-accent hover:text-blue-300"
                >
                  {displayBandCode(createdGroup.code)}
                </button>
                <p className="text-xs text-ink-dim mt-1">
                  {copiedKey === CREATED_CODE_KEY ? copyFeedback.copied : copyFeedback.clickToCopy}
                </p>
              </div>
              <button
                onClick={onClose}
                className="w-full py-2 bg-accent-strong hover:bg-accent-press text-on-accent rounded-none font-medium transition-colors"
              >
                Done
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-sm text-ink-muted mb-1">Band Name</label>
                {/* Keep in sync with backend MAX_BAND_NAME_LENGTH. */}
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={100}
                  placeholder="e.g., Friday Jazz Trio"
                  className="w-full px-3 py-2 bg-surface border-2 border-line rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong"
                  autoFocus
                />
              </div>

              {error && (
                <p className="text-sm text-danger">{error}</p>
              )}

              <div className="flex gap-2">
                <button
                  onClick={onClose}
                  className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreate}
                  disabled={!name.trim() || creating}
                  className="flex-1 py-2 bg-accent-strong hover:bg-accent-press disabled:bg-forge-500/50 text-on-accent rounded-none font-medium transition-colors"
                >
                  {creating ? 'Creating...' : 'Create'}
                </button>
              </div>
            </div>
          )}
        </div>
    </SubModal>
  );
}

// --- Join Group Modal ---

interface JoinGroupModalProps {
  onClose: () => void;
  onJoin: (code: string) => Promise<Group>;
}

function JoinGroupModal({ onClose, onJoin }: JoinGroupModalProps) {
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleJoin = async () => {
    if (!code.trim()) return;

    try {
      setJoining(true);
      setError(null);
      const normalizedCode = code.trim().toLowerCase();
      await onJoin(normalizedCode);
      sendTelemetry('band_join', { bandCode: normalizedCode });
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message === ALREADY_MEMBER_ERROR) {
        // A retry after a join that actually landed (#339) — already in, so
        // close like a success. No telemetry: nothing joined this time.
        onClose();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to join band');
    } finally {
      setJoining(false);
    }
  };

  return (
    <SubModal title="Join Band" onClose={onClose}>
        <div className="p-4 space-y-4">
          <div>
            <label className="block text-sm text-ink-muted mb-1">Band Code</label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={BAND_CODE_COPY.joinPlaceholder}
              className="w-full px-3 py-2 bg-surface border-2 border-line rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong font-mono"
              autoFocus
            />
            <p className="text-xs text-ink-dim mt-1">Ask your bandmate for the code</p>
          </div>

          {error && (
            <p className="text-sm text-danger">{error}</p>
          )}

          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleJoin}
              disabled={!code.trim() || joining}
              className="flex-1 py-2 bg-accent-strong hover:bg-accent-press disabled:bg-forge-500/50 text-on-accent rounded-none font-medium transition-colors"
            >
              {joining ? 'Joining...' : 'Join'}
            </button>
          </div>
        </div>
    </SubModal>
  );
}

// --- Members Modal ---

interface MembersModalProps {
  group: Group;
  members: GroupMember[];
  displayNames: Map<string, string>;
  currentUid: string;
  onEvict: (uid: string) => Promise<void>;
  onTransfer: (uid: string) => Promise<void>;
  onClose: () => void;
}

// #818 ruling 2: which row action is awaiting confirmation. The dialog is a
// DOM descendant of this modal's panel, so the inner Tab trap wins (#465)
// and Escape closes only the confirmation (the modal stack's innermost).
type MemberConfirm = { kind: 'transfer' | 'remove'; uid: string; name: string };

function MembersModal({ group, members, displayNames, currentUid, onEvict, onTransfer, onClose }: MembersModalProps) {
  const [confirm, setConfirm] = useState<MemberConfirm | null>(null);
  const { copiedKey, copy: copyToClipboard } = useCopyFeedback();

  return (
    <SubModal title={group.name} onClose={onClose} panelClass="max-h-[80vh] overflow-y-auto">
        <div className="p-4">
          <p className="text-xs text-ink-muted uppercase tracking-wide mb-3">
            {members.length} member{members.length !== 1 ? 's' : ''}
          </p>

          <div className="space-y-2">
            {members.map((member) => {
              const badge = memberBadge(group, member);
              const actions = memberRowActions(group, member, currentUid);
              const name = displayNames.get(member.userId) || member.userId.slice(0, 8) + '...';
              return (
                <div
                  key={member.userId}
                  className="p-3 bg-surface rounded-none border-2 border-line flex items-center justify-between gap-2"
                >
                  <span className="text-ink-strong text-sm truncate">
                    {name}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {badge && (
                      <span className="text-xs text-accent bg-forge-500/20 px-2 py-0.5 rounded">
                        {badge}
                      </span>
                    )}
                    {actions.includes('makeOwner') && (
                      <button
                        onClick={() => setConfirm({ kind: 'transfer', uid: member.userId, name })}
                        aria-label={`Make ${name} owner`}
                        className="min-h-[44px] px-2 text-xs text-ink-muted hover:text-accent transition-colors"
                      >
                        Make owner
                      </button>
                    )}
                    {actions.includes('remove') && (
                      <button
                        onClick={() => setConfirm({ kind: 'remove', uid: member.userId, name })}
                        aria-label={`Remove ${name}`}
                        className="min-h-[44px] px-2 text-xs text-ink-muted hover:text-danger transition-colors"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 p-3 bg-surface rounded-none border-2 border-line">
            <p className="text-xs text-ink-muted mb-1">Share this code:</p>
            <button
              onClick={() => copyToClipboard(MEMBERS_CODE_KEY, group.code)}
              className="font-mono text-accent hover:text-blue-300"
            >
              {copiedKey === MEMBERS_CODE_KEY ? copyFeedback.copied : displayBandCode(group.code)}
            </button>
          </div>
        </div>

        {confirm?.kind === 'transfer' && (
          <ConfirmDialog
            title={BAND_ACTIONS_COPY.transferTitle}
            body={BAND_ACTIONS_COPY.transferBody(confirm.name, group.name)}
            confirmLabel={BAND_ACTIONS_COPY.transferConfirm}
            errorFallback={BAND_ACTIONS_COPY.transferFailed}
            onConfirm={() => onTransfer(confirm.uid)}
            onClose={() => setConfirm(null)}
          />
        )}
        {confirm?.kind === 'remove' && (
          <ConfirmDialog
            title={BAND_ACTIONS_COPY.removeTitle}
            body={BAND_ACTIONS_COPY.removeBody(confirm.name, group.name)}
            confirmLabel={BAND_ACTIONS_COPY.removeConfirm}
            danger
            errorFallback={BAND_ACTIONS_COPY.removeFailed}
            onConfirm={() => onEvict(confirm.uid)}
            onClose={() => setConfirm(null)}
          />
        )}
    </SubModal>
  );
}
