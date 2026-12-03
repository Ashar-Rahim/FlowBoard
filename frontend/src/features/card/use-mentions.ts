import { useMemo } from 'react';
import type { MentionCandidate } from '@/components/editor/RichEditor';
import { useMembers } from '@/features/board/store';

/** Board members as @mention candidates (handle = username, the form the backend parses). */
export function useMentionCandidates(): MentionCandidate[] {
  const members = useMembers();
  return useMemo(
    () =>
      members
        .filter((m) => m.user.username)
        .map((m) => ({ id: m.user.id, handle: m.user.username, name: m.user.full_name || m.user.username, avatarUrl: m.user.avatar_url })),
    [members],
  );
}
