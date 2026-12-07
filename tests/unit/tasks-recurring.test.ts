import { describe, expect, it } from "vitest";
import { runRecurringTasks, type DueRecurrence, type GiveInput, type RecurringDeps } from "@/lib/tasks/recurring-core";

function rec(over: Partial<DueRecurrence> = {}): DueRecurrence {
  return {
    id: 1,
    title: "Weekly stock check",
    description: null,
    typeId: null,
    priorityId: null,
    assigneeId: 3,
    frequency: "WEEKLY",
    weekday: 1,
    dayOfMonth: null,
    dueInDays: 2,
    values: {},
    nextOn: "2026-12-07",
    createdById: 50,
    createdByName: "Lakshmi N",
    assignee: { name: "Ravi K", userId: 30, left: false },
    ...over,
  };
}

/** In-memory stand-in for the database and notifications. */
function fakeDeps(initial: DueRecurrence[], stageId: number | null = 11) {
  const store = new Map(initial.map((r) => [r.id, { ...r, isActive: true }]));
  const tasks: { id: number; recurrenceId: number; input: GiveInput }[] = [];
  const notes: { to: number[]; title: string; link?: string }[] = [];
  const paused: number[] = [];
  const deps: RecurringDeps = {
    async dueRecurrences(today, ids) {
      return [...store.values()].filter((r) => r.isActive && r.nextOn <= today && (!ids || ids.includes(r.id)));
    },
    async firstStageId() {
      return stageId;
    },
    async give(r, input) {
      const row = store.get(r.id)!;
      if (row.nextOn !== r.nextOn) return null; // someone else moved it on
      row.nextOn = input.nextOn;
      const id = 1000 + tasks.length;
      tasks.push({ id, recurrenceId: r.id, input });
      return id;
    },
    async pause(r) {
      store.get(r.id)!.isActive = false;
      paused.push(r.id);
    },
    async notify(to, m) {
      notes.push({ to, title: m.title, link: m.link });
    },
  };
  return { deps, store, tasks, notes, paused };
}

describe("recurring task run", () => {
  it("gives the task on its day, sets the due date, tells the assignee and moves to the next week", async () => {
    const f = fakeDeps([rec()]);
    const r = await runRecurringTasks("2026-12-07", f.deps);
    expect(r.created).toEqual([{ recurrenceId: 1, taskId: 1000, assigneeId: 3 }]);
    expect(f.tasks[0]!.input).toEqual({ onDate: "2026-12-07", dueDate: "2026-12-09", stageId: 11, nextOn: "2026-12-14" });
    expect(f.store.get(1)!.nextOn).toBe("2026-12-14");
    expect(f.notes).toEqual([{ to: [30], title: "New task: Weekly stock check", link: "/tasks?id=1000" }]);
  });

  it("does nothing before the day, and only once on the day", async () => {
    const f = fakeDeps([rec()]);
    expect((await runRecurringTasks("2026-12-06", f.deps)).created).toEqual([]);
    await runRecurringTasks("2026-12-07", f.deps);
    expect((await runRecurringTasks("2026-12-07", f.deps)).created).toEqual([]);
    expect(f.tasks).toHaveLength(1);
  });

  it("catches up at most one task after missed days and moves past today", async () => {
    const f = fakeDeps([rec({ frequency: "DAILY", weekday: null, nextOn: "2026-12-01", dueInDays: null })]);
    const r = await runRecurringTasks("2026-12-05", f.deps);
    expect(r.created).toHaveLength(1);
    expect(f.tasks[0]!.input).toMatchObject({ onDate: "2026-12-05", dueDate: null, nextOn: "2026-12-06" });
  });

  it("monthly on the 31st lands on the last day of February", async () => {
    const f = fakeDeps([rec({ frequency: "MONTHLY", weekday: null, dayOfMonth: 31, nextOn: "2027-01-31" })]);
    await runRecurringTasks("2027-01-31", f.deps);
    expect(f.store.get(1)!.nextOn).toBe("2027-02-28");
    await runRecurringTasks("2027-02-28", f.deps);
    expect(f.store.get(1)!.nextOn).toBe("2027-03-31");
    expect(f.tasks).toHaveLength(2);
  });

  it("pauses a recurrence whose assignee has left and tells its creator", async () => {
    const f = fakeDeps([rec({ assignee: { name: "Ravi K", userId: 30, left: true } })]);
    const r = await runRecurringTasks("2026-12-07", f.deps);
    expect(r).toMatchObject({ created: [], paused: [1] });
    expect(f.store.get(1)!.isActive).toBe(false);
    expect(f.notes[0]).toMatchObject({ to: [50], link: "/tasks?view=recurring" });
  });

  it("doesn't notify someone who gave the task to themselves; runs only the ids asked for", async () => {
    const f = fakeDeps([rec({ createdById: 30 }), rec({ id: 2, assigneeId: 4, assignee: { name: "Meena", userId: 40, left: false } })]);
    const r = await runRecurringTasks("2026-12-07", f.deps, { ids: [1] });
    expect(r.created.map((c) => c.recurrenceId)).toEqual([1]);
    expect(f.notes).toEqual([]);
  });

  it("skips one another run already gave", async () => {
    const f = fakeDeps([rec()]);
    const stale = rec();
    f.store.get(1)!.nextOn = "2026-12-14";
    const deps: RecurringDeps = { ...f.deps, dueRecurrences: async () => [stale] };
    expect(await runRecurringTasks("2026-12-07", deps)).toMatchObject({ created: [], skipped: [1] });
  });

  it("refuses to run without a stage to start in", async () => {
    const f = fakeDeps([rec()], null);
    await expect(runRecurringTasks("2026-12-07", f.deps)).rejects.toThrow(/stage/);
  });
});
