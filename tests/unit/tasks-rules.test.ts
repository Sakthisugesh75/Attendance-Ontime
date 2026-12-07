import { describe, expect, it } from "vitest";
import type { Permission } from "@/lib/access/permissions";
import { assignableIds, assignsOthers, canAssignTo, compareTasks, dueState, nextOccurrence, repeatLabel, taskRights, weekRange, type StaffLink } from "@/lib/tasks/rules";

// 1 CEO → 2 Manager → 3, 4 (3 → 5). 6 reports to nobody. 4 has left. 7 reports to 9, who has left, and 9 reports to 2.
const staff: StaffLink[] = [
  { id: 1, managerId: null, active: true },
  { id: 2, managerId: 1, active: true },
  { id: 3, managerId: 2, active: true },
  { id: 4, managerId: 2, active: false },
  { id: 5, managerId: 3, active: true },
  { id: 6, managerId: null, active: true },
  { id: 9, managerId: 2, active: false },
  { id: 7, managerId: 9, active: true },
];
const actor = (employeeId: number | null, permissions: Permission[] = [], isSuperAdmin = false) => ({ id: 100 + (employeeId ?? 0), employeeId, permissions, isSuperAdmin });
const sorted = (ids: number[] | null) => (ids === null ? null : [...ids].sort((a, b) => a - b));

describe("who may give a task to whom", () => {
  it("everyone can give themselves a task, nobody else", () => {
    expect(assignableIds(actor(3), [3], staff)).toEqual([3]);
    expect(assignsOthers([3], 3)).toBe(false);
  });

  it("tasks.manage alone does not allow assigning", () => {
    expect(assignableIds(actor(2, ["tasks.manage"]), null, staff)).toEqual([2]);
  });

  it("assign.team reaches everyone below, directly or through others (also through someone who left), active only", () => {
    expect(sorted(assignableIds(actor(2, ["tasks.assign.team"]), [2], staff))).toEqual([2, 3, 5, 7]);
    expect(sorted(assignableIds(actor(3, ["tasks.assign.team"]), [3], staff))).toEqual([3, 5]);
  });

  it("assign.all reaches everyone in reach; null reach means anyone", () => {
    expect(assignableIds(actor(3, ["tasks.assign.all"]), null, staff)).toBeNull();
    expect(sorted(assignableIds(actor(3, ["tasks.assign.all"]), [3, 4, 6], staff))).toEqual([3, 6]);
  });

  it("Super Admins can give tasks to anyone; a user with no employee record and no rights to nobody", () => {
    expect(assignableIds(actor(null, [], true), [], staff)).toBeNull();
    expect(assignableIds(actor(null), [], staff)).toEqual([]);
  });

  it("canAssignTo checks the list, or that the person is active when anyone goes", () => {
    expect(canAssignTo([2, 3], 3)).toBe(true);
    expect(canAssignTo([2, 3], 6)).toBe(false);
    expect(canAssignTo(null, 4, new Set([1, 2, 3]))).toBe(false);
    expect(canAssignTo(null, 3, new Set([1, 2, 3]))).toBe(true);
  });
});

describe("what someone may do with a task", () => {
  const task = { assigneeId: 3, createdById: 102 };
  it("the assignee works on it but can't edit a task someone else gave", () => {
    expect(taskRights(actor(3), task, { assignable: [3], reach: [3] })).toEqual({ view: true, work: true, edit: false });
  });
  it("the creator and the manager who can assign to the assignee can edit", () => {
    expect(taskRights(actor(2), task, { assignable: [2], reach: [2] }).edit).toBe(true); // creator (user 102)
    expect(taskRights(actor(1, ["tasks.assign.team"]), task, { assignable: [1, 2, 3, 5], reach: [1, 2, 3, 5] }).edit).toBe(true);
  });
  it("tasks.manage edits within reach only; strangers see nothing", () => {
    expect(taskRights(actor(6, ["tasks.manage"]), task, { assignable: [6], reach: null }).edit).toBe(true);
    expect(taskRights(actor(6, ["tasks.manage"]), task, { assignable: [6], reach: [6] })).toEqual({ view: false, work: false, edit: false });
  });
  it("an assignee who gave themselves the task can edit it", () => {
    expect(taskRights(actor(3), { assigneeId: 3, createdById: 103 }, { assignable: [3], reach: [3] }).edit).toBe(true);
  });
});

describe("due dates and order", () => {
  it("names where a due date stands", () => {
    expect(dueState("2026-12-04", "2026-12-05", false)).toBe("overdue");
    expect(dueState("2026-12-05", "2026-12-05", false)).toBe("today");
    expect(dueState("2026-12-12", "2026-12-05", false)).toBe("soon");
    expect(dueState("2026-12-13", "2026-12-05", false)).toBe("later");
    expect(dueState(null, "2026-12-05", false)).toBe("none");
    expect(dueState("2026-12-01", "2026-12-05", true)).toBe("done");
  });

  it("sorts overdue first, then by due date, no date last, finished at the end", () => {
    const today = "2026-12-05";
    const rows = [
      { id: 1, dueDate: null, done: false },
      { id: 2, dueDate: "2026-12-09", done: false },
      { id: 3, dueDate: "2026-12-01", done: true },
      { id: 4, dueDate: "2026-12-03", done: false },
      { id: 5, dueDate: "2026-12-06", done: false },
    ];
    expect(rows.sort((a, b) => compareTasks(a, b, today)).map((r) => r.id)).toEqual([4, 5, 2, 1, 3]);
  });

  it("this week runs Monday to Sunday", () => {
    expect(weekRange("2026-12-05")).toEqual({ from: "2026-11-30", to: "2026-12-06" }); // Saturday
    expect(weekRange("2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06" }); // Sunday
    expect(weekRange("2026-11-30")).toEqual({ from: "2026-11-30", to: "2026-12-06" }); // Monday
  });
});

describe("nextOccurrence", () => {
  it("daily: the next day, or the same day when inclusive", () => {
    expect(nextOccurrence("2026-12-31", { frequency: "DAILY" })).toBe("2027-01-01");
    expect(nextOccurrence("2026-12-05", { frequency: "DAILY" }, true)).toBe("2026-12-05");
  });

  it("weekly: the next chosen weekday", () => {
    // 2026-12-05 is a Saturday
    expect(nextOccurrence("2026-12-05", { frequency: "WEEKLY", weekday: 1 })).toBe("2026-12-07");
    expect(nextOccurrence("2026-12-05", { frequency: "WEEKLY", weekday: 6 })).toBe("2026-12-12");
    expect(nextOccurrence("2026-12-05", { frequency: "WEEKLY", weekday: 6 }, true)).toBe("2026-12-05");
    expect(nextOccurrence("2026-12-05", { frequency: "WEEKLY", weekday: 0 })).toBe("2026-12-06");
  });

  it("monthly: the day in this or the next month", () => {
    expect(nextOccurrence("2026-12-05", { frequency: "MONTHLY", dayOfMonth: 10 })).toBe("2026-12-10");
    expect(nextOccurrence("2026-12-10", { frequency: "MONTHLY", dayOfMonth: 10 })).toBe("2027-01-10");
    expect(nextOccurrence("2026-12-10", { frequency: "MONTHLY", dayOfMonth: 10 }, true)).toBe("2026-12-10");
  });

  it("monthly on the 31st uses the last day of shorter months, February included", () => {
    expect(nextOccurrence("2027-01-31", { frequency: "MONTHLY", dayOfMonth: 31 })).toBe("2027-02-28");
    expect(nextOccurrence("2027-02-28", { frequency: "MONTHLY", dayOfMonth: 31 })).toBe("2027-03-31");
    expect(nextOccurrence("2027-03-31", { frequency: "MONTHLY", dayOfMonth: 31 })).toBe("2027-04-30");
    expect(nextOccurrence("2026-12-31", { frequency: "MONTHLY", dayOfMonth: 31 })).toBe("2027-01-31");
    expect(nextOccurrence("2027-02-01", { frequency: "MONTHLY", dayOfMonth: 30 }, true)).toBe("2027-02-28");
  });

  it("leap years give 29 February", () => {
    expect(nextOccurrence("2028-01-31", { frequency: "MONTHLY", dayOfMonth: 31 })).toBe("2028-02-29");
    expect(nextOccurrence("2028-02-28", { frequency: "MONTHLY", dayOfMonth: 29 }, true)).toBe("2028-02-29");
    expect(nextOccurrence("2028-02-29", { frequency: "MONTHLY", dayOfMonth: 29 })).toBe("2028-03-29");
    expect(nextOccurrence("2100-01-31", { frequency: "MONTHLY", dayOfMonth: 31 })).toBe("2100-02-28"); // not a leap year
  });

  it("describes the rule in plain words", () => {
    expect(repeatLabel({ frequency: "DAILY" })).toBe("Every day");
    expect(repeatLabel({ frequency: "WEEKLY", weekday: 1 })).toBe("Every Monday");
    expect(repeatLabel({ frequency: "MONTHLY", dayOfMonth: 31 })).toBe("Every month on the 31st (or the last day)");
    expect(repeatLabel({ frequency: "MONTHLY", dayOfMonth: 2 })).toBe("Every month on the 2nd");
  });
});
