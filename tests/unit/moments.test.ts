import { describe, expect, it } from "vitest";
import { goodbyeMoment, istClock, notificationMoment, punchInMoment, punchOutMoment, taskStageMoment, welcomeMoment } from "@/lib/moments";

// 11 Dec 2026 is a Friday. IST = UTC + 5:30.
const ist = (hh: number, mm = 0, day = 11) => new Date(Date.UTC(2026, 11, day, hh, mm) - 330 * 60_000);

describe("moments", () => {
  it("reads the IST clock", () => {
    expect(istClock(ist(9, 15))).toEqual({ hour: 9, weekday: 5 });
    expect(istClock(ist(23, 50, 13))).toEqual({ hour: 23, weekday: 0 });
  });

  it("greets by the time of day, with the person's name", () => {
    expect(welcomeMoment("Meena", ist(5)).title).toBe("Up early, Meena");
    expect(welcomeMoment("Meena", ist(9)).title).toBe("Happy Friday, Meena");
    expect(welcomeMoment("Meena", ist(9, 0, 7)).title).toBe("Happy Monday, Meena");
    expect(welcomeMoment("Meena", ist(9, 0, 9), 0).title).toBe("Good morning, Meena");
    expect(welcomeMoment("Meena", ist(14), 0).art).toBe("sun");
    expect(welcomeMoment("Meena", ist(19)).title).toBe("Good evening, Meena");
    expect(welcomeMoment("Meena", ist(22)).title).toBe("Working late, Meena?");
    expect(welcomeMoment("  ", ist(22)).title).toBe("Working late, there?");
  });

  it("says goodbye, with a weekend wish on Friday afternoons", () => {
    expect(goodbyeMoment(ist(16)).title).toMatch(/weekend/);
    expect(goodbyeMoment(ist(10, 0, 9)).body).toBe("Have a good day.");
    expect(goodbyeMoment(ist(20, 0, 9)).art).toBe("moon");
  });

  it("marks punch-ins as late, early or on time", () => {
    // Shift 09:30, late after 09:45 (grace 15); late minutes count from 09:30.
    const late = punchInMoment(10 * 60 + 2, 570, 585, 0);
    expect(late.kind).toBe("late");
    expect(late.title).toBe("Punched in, 32 min late");
    expect(punchInMoment(11 * 60 + 40, 570, 585, 0).title).toBe("Punched in, 2h 10m late");
    expect(punchInMoment(9 * 60 + 40, 570, 585, 0).kind).toBe("ontime");
    expect(punchInMoment(9 * 60, 570, 585, 0).kind).toBe("early");
    expect(punchInMoment(15 * 60, null, null, 0).kind).toBe("ontime");
  });

  it("celebrates a full day at punch-out, and stays calm for a short one", () => {
    expect(punchOutMoment(9 * 60 + 5, 540)).toMatchObject({ title: "Done for today!", confetti: true, body: "9h 5m worked. Great effort." });
    expect(punchOutMoment(200, 540)).toMatchObject({ title: "Punched out", body: "3h 20m today. Get some rest." });
  });

  it("turns decisions and tasks in the bell into moments, and ignores the rest", () => {
    expect(notificationMoment({ title: "Leave request approved", body: "14 Jan 2027\nComment: ok" })).toMatchObject({ kind: "approved", title: "Leave approved!", body: "14 Jan 2027", confetti: true });
    expect(notificationMoment({ title: "Leave request rejected" })?.kind).toBe("rejected");
    expect(notificationMoment({ title: "Cancellation declined: leave stays approved" })?.kind).toBe("rejected");
    expect(notificationMoment({ title: "Leave request approved by Lakshmi N, waiting for an admin" })).toMatchObject({ kind: "approved", art: "hourglass" });
    expect(notificationMoment({ title: "New task: Edit the reel", link: "/tasks?id=4" })).toMatchObject({ kind: "task-new", body: "Edit the reel", href: "/tasks?id=4" });
    expect(notificationMoment({ title: "Task done: Edit the reel" })?.kind).toBe("task-done");
    expect(notificationMoment({ title: "Missing punch-out on 10 Dec" })).toBeNull();
    expect(notificationMoment({ title: "New Leave request from Meena Krishnan" })).toBeNull();
  });

  it("names the stage a task moved to", () => {
    expect(taskStageMoment("In progress", false).title).toBe("Moved to In progress");
    expect(taskStageMoment("Done", true)).toMatchObject({ kind: "task-done", confetti: true });
  });
});
