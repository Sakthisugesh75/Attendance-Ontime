import { describe, expect, it } from "vitest";
import { leaveCodeFromRemark, leaveTypeForRemark } from "@/lib/leave-remark";

const TYPES = [
  { id: 1, code: "SL", name: "Sick Leave", isPaid: true },
  { id: 2, code: "EL", name: "Earned Leave", isPaid: true },
  { id: 3, code: "CL", name: "Casual Leave", isPaid: true },
  { id: 4, code: "LOP", name: "Loss of Pay", isPaid: false },
];

describe("leave type from an imported remark", () => {
  it("reads the code or word in the remark", () => {
    expect(leaveCodeFromRemark("CL")).toBe("CL");
    expect(leaveCodeFromRemark("Sick leave")).toBe("SL");
    expect(leaveCodeFromRemark("el")).toBe("EL");
    expect(leaveCodeFromRemark("LOP")).toBe("LOP");
    expect(leaveCodeFromRemark("unpaid sick leave")).toBe("LOP");
    expect(leaveCodeFromRemark("leave")).toBeNull();
    expect(leaveCodeFromRemark(null)).toBeNull();
    // A word that only contains the letters is not a code.
    expect(leaveCodeFromRemark("cancelled shoot, leave")).toBeNull();
  });

  it("picks the matching type, else Casual Leave", () => {
    expect(leaveTypeForRemark("Sick", TYPES)).toBe(1);
    expect(leaveTypeForRemark("LOP", TYPES)).toBe(4);
    expect(leaveTypeForRemark("leave", TYPES)).toBe(3);
    expect(leaveTypeForRemark(null, TYPES)).toBe(3);
  });

  it("matches by name when codes differ, and falls back to the first paid type", () => {
    const renamed = [
      { id: 7, code: "LWP", name: "Unpaid leave", isPaid: false },
      { id: 8, code: "ML", name: "Medical leave", isPaid: true },
      { id: 9, code: "AL", name: "Annual leave", isPaid: true },
    ];
    expect(leaveTypeForRemark("sick", renamed)).toBe(8);
    expect(leaveTypeForRemark("lop", renamed)).toBe(7);
    expect(leaveTypeForRemark("leave", renamed)).toBe(8);
    expect(leaveTypeForRemark("leave", [])).toBeNull();
  });
});
