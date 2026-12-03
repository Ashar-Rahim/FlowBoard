import { describe, expect, it } from 'vitest';
import type { DatedCard } from '@/api/types';
import { groupTasks } from './task-utils';

const card = (id: string, due: string | null) => ({ id, title: id, due_date: due, completed_at: null, due_complete: false }) as unknown as DatedCard;

describe('groupTasks', () => {
  it('buckets open tasks into Overdue / Today / This week / Later / No due date', () => {
    const now = new Date('2026-12-02T12:00:00'); // a Wednesday
    const groups = groupTasks(
      [
        card('late', '2026-12-01T09:00:00'),
        card('tonight', '2026-12-02T18:00:00'),
        card('friday', '2026-12-04T10:00:00'),
        card('sunday', '2026-12-06T22:00:00'),
        card('next-week', '2026-12-08T10:00:00'),
        card('someday', null),
      ],
      now,
    );
    expect(groups.map((g) => [g.title, g.cards.map((c) => c.id)])).toEqual([
      ['Overdue', ['late']],
      ['Today', ['tonight']],
      ['This week', ['friday', 'sunday']],
      ['Later', ['next-week']],
      ['No due date', ['someday']],
    ]);
  });

  it('drops empty groups', () => {
    expect(groupTasks([card('a', null)], new Date()).map((g) => g.key)).toEqual(['none']);
  });
});
