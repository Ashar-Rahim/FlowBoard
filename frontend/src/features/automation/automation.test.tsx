import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { automationDb } from '@/mocks/automation-handlers';
import { db } from '@/mocks/db';
import { renderApp, signIn } from '@/test/render';
import { applyEvent } from '@/features/board/events';
import { moveCard } from '@/features/board/pending';
import { useBoardStore } from '@/features/board/store';

const sprint = () => db.boards.find((b) => b.title === 'Sprint 24')!;

async function openAutomation() {
  await signIn();
  const app = renderApp(`/b/${sprint().id}/sprint-24`);
  await screen.findByRole('heading', { name: 'To do', level: 2 });
  await app.user.click(screen.getByRole('button', { name: /^Automation$/ }));
  const sheet = await screen.findByRole('dialog', { name: /Automation/ });
  return { ...app, sheet };
}

// Long click-through flows: give them room when the suite runs in parallel.
describe('automation builder', { timeout: 30_000 }, () => {
  it('builds “moved to Done → mark complete + add label Shipped” in a few clicks, and the rule fires', async () => {
    const { user, sheet, queryClient } = await openAutomation();
    let interactions = 0;
    const click = async (el: Element) => {
      interactions += 1;
      await user.click(el);
    };

    await click(await within(sheet).findByRole('button', { name: 'Create a rule' }));
    // The trigger pill opens by itself on a new rule.
    await click(await screen.findByRole('option', { name: 'A card is moved to a list' }));
    await click(within(screen.getByRole('listbox', { name: 'List' })).getByRole('option', { name: 'Done' }));
    await click(screen.getByRole('button', { name: /Add action/ }));
    await click(screen.getByRole('option', { name: 'Mark it complete' }));
    await click(screen.getByRole('button', { name: /Add action/ }));
    await click(screen.getByRole('option', { name: 'Add a label' }));
    interactions += 1;
    await user.type(screen.getByRole('textbox', { name: 'Search label' }), 'Shipped');
    await click(screen.getByRole('button', { name: 'Create label “Shipped”' }));

    // The summary reads as plain English before saving.
    await waitFor(() => expect(screen.getByTestId('rule-summary')).toHaveTextContent('When a card is moved to Done, mark it complete and add the Shipped label.'));
    await click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(automationDb.rules).toHaveLength(1));
    // Ten interactions, no typing beyond the new label's name: well inside 30 seconds.
    expect(interactions).toBeLessThanOrEqual(10);

    const rule = automationDb.rules[0]!;
    expect(rule.name).toBe('When a card is moved to Done, mark it complete and add the Shipped label');
    const list = await within(sheet).findByRole('list', { name: 'Rules' });
    expect(within(list).getByText('Hasn’t run yet')).toBeInTheDocument();

    // Move a card into Done: FlowBot marks it complete and labels it, live.
    const s = useBoardStore.getState();
    const done = s.listOrder.find((id) => s.lists[id]!.title === 'Done')!;
    const cardId = s.cardOrder[s.listOrder.find((id) => s.lists[id]!.title === 'Doing')!]![0]!;
    moveCard(cardId, done, 0);
    const shipped = db.labels.find((l) => l.name === 'Shipped')!;
    await waitFor(() => {
      const card = db.cards.find((c) => c.id === cardId)!;
      expect(card.due_complete).toBe(true);
      expect(card.label_ids).toContain(shipped.id);
    });
    // The server announces the finished run on the board socket (tests deliver socket events by hand).
    await waitFor(() => expect(automationDb.runs[0]?.status).toBe('success'));
    applyEvent({ type: 'automation.ran', seq: 500, actor_id: 'u-flowbot', payload: { run: automationDb.runs[0] } }, { qc: queryClient, meId: 'u-demo' });
    await waitFor(() => expect(within(list).getByText('Succeeded')).toBeInTheDocument());
    expect(within(list).getByText('1 run')).toBeInTheDocument();
  });

  it('shows what is missing inline, before anything is sent', async () => {
    const { user, sheet } = await openAutomation();
    await user.click(await within(sheet).findByRole('button', { name: 'Create a rule' }));
    await screen.findByRole('listbox', { name: 'Triggers' });
    await user.keyboard('{Escape}'); // close the auto-opened trigger menu, not the sheet
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Triggers' })).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Trigger: Pick what starts it.');
    expect(alert).toHaveTextContent('Actions: Add at least one action.');
    expect(automationDb.rules).toHaveLength(0);
  });

  it('puts the server’s objections next to the part they’re about', async () => {
    const { user, sheet } = await openAutomation();
    await user.click(await within(sheet).findByRole('button', { name: /Start from a template/ }));
    await user.click(screen.getByRole('button', { name: /Move to Done → mark complete/ }));
    // Someone archives Done while the rule is being written.
    db.lists.find((l) => l.board_id === sprint().id && l.title === 'Done')!.archived_at = new Date().toISOString();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Trigger: Pick an open list on this board.');
    expect(screen.getByRole('button', { name: /^Trigger:/ })).toHaveAttribute('aria-invalid', 'true');
    expect(automationDb.rules).toHaveLength(0);
  });

  it('tests a rule on existing cards without changing anything', async () => {
    const { user, sheet } = await openAutomation();
    await user.click(await within(sheet).findByRole('button', { name: 'Create a rule' }));
    await user.click(await screen.findByRole('option', { name: 'A card is added' }));
    await user.click(screen.getByRole('button', { name: /only if/ }));
    await user.click(screen.getByRole('option', { name: 'It is in a list' }));
    await user.click(within(screen.getByRole('listbox', { name: 'List' })).getByRole('option', { name: 'Doing' }));
    await user.click(screen.getByRole('button', { name: /Add action/ }));
    await user.click(screen.getByRole('option', { name: 'Archive the card' }));
    const before = JSON.stringify(db.cards);
    await user.click(screen.getByRole('button', { name: /Test on existing cards/ }));
    const result = await screen.findByRole('status', { name: 'Test result' });
    expect(result).toHaveTextContent(/2 open cards meet the conditions right now/);
    expect(result).toHaveTextContent('Command palette search ranking');
    expect(JSON.stringify(db.cards)).toBe(before);
  });

  it('starts from a template, and lists, toggles, duplicates and deletes rules', async () => {
    const { user, sheet } = await openAutomation();
    await user.click(await within(sheet).findByRole('button', { name: /Start from a template/ }));
    await user.click(screen.getByRole('button', { name: /Move to Done → mark complete/ }));
    expect(screen.getByTestId('rule-summary')).toHaveTextContent('When a card is moved to Done, mark it complete.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const list = await within(sheet).findByRole('list', { name: 'Rules' });
    expect(within(list).getByText('Finish cards in Done')).toBeInTheDocument();

    await user.click(within(list).getByRole('switch', { name: 'Turn off Finish cards in Done' }));
    await waitFor(() => expect(automationDb.rules[0]!.enabled).toBe(false));

    await user.click(within(list).getByRole('button', { name: 'Options for Finish cards in Done' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Finish cards in Done (copy)');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(automationDb.rules).toHaveLength(2));

    await user.click(await within(sheet).findByRole('button', { name: 'Options for Finish cards in Done (copy)' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmBox = await screen.findByRole('alertdialog');
    await user.click(within(confirmBox).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(automationDb.rules).toHaveLength(1));
  });

  it('schedules a weekly command from the template and reads it back in words', async () => {
    const { user, sheet } = await openAutomation();
    await user.click(within(sheet).getByRole('tab', { name: /Scheduled/ }));
    await user.click(await within(sheet).findByRole('button', { name: /Start from a template/ }));
    await user.click(screen.getByRole('button', { name: /Every Monday, create a weekly review card/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(automationDb.commands).toHaveLength(1));
    expect(automationDb.commands[0]).toMatchObject({ cron: '0 9 * * mon' });
    const list = await within(sheet).findByRole('list', { name: 'Scheduled' });
    expect(within(list).getByText(/^Every Monday at 09:00/)).toBeInTheDocument();
  });
});

describe('buttons and the run log', { timeout: 30_000 }, () => {
  it('runs a card button from the card, then shows the run in the log', async () => {
    const { user, sheet } = await openAutomation();
    await user.click(within(sheet).getByRole('tab', { name: /Card buttons/ }));
    await user.click(await within(sheet).findByRole('button', { name: /Start from a template/ }));
    await user.click(screen.getByRole('button', { name: /Card button: Ship it/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(automationDb.buttons).toHaveLength(1));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Automation/ })).not.toBeInTheDocument());

    await user.click(screen.getByRole('link', { name: /Command palette search ranking/ }));
    const modal = await screen.findByRole('dialog');
    await user.click(await within(modal).findByRole('button', { name: 'Ship it' }));
    expect(await screen.findByText('Ship it: done')).toBeInTheDocument();
    const card = db.cards.find((c) => c.title === 'Command palette search ranking')!;
    expect(db.lists.find((l) => l.id === card.list_id)!.title).toBe('Done');
    expect(card.due_complete).toBe(true);
    expect(automationDb.runs[0]).toMatchObject({ status: 'success', source: 'button', card_id: card.id });
  });

  it('lists failed runs with expandable error details', async () => {
    automationDb.runs.push({
      id: 'run-1',
      board_id: sprint().id,
      source: 'rule',
      name: 'Post to Slack',
      rule_id: 'r1',
      button_id: null,
      command_id: null,
      card_id: null,
      status: 'failed',
      started_at: new Date().toISOString(),
      duration_ms: 5012,
      error: 'Webhook timed out after 5 s',
      triggered_by_event: {},
      depth: 0,
    });
    const { user, sheet } = await openAutomation();
    await user.click(within(sheet).getByRole('tab', { name: /Run log/ }));
    const table = await within(sheet).findByRole('table');
    const row = within(table).getByText('Post to Slack').closest('tr')!;
    expect(within(row).getByText('Failed')).toBeInTheDocument();
    expect(within(row).getByText('5.0 s')).toBeInTheDocument();
    expect(within(row).getByText('Whole board')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Show details' }));
    expect(within(table).getByText('Webhook timed out after 5 s')).toBeInTheDocument();
  });
});
