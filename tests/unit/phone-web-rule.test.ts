import { describe, expect, it } from "vitest";
import { choiceOf, phoneWebSource, valueOf, websiteOnPhoneAllowed } from "@/lib/phone-web-rule";

describe("phone browser rule", () => {
  it("follows the role when nothing more specific is set", () => {
    expect(websiteOnPhoneAllowed({ role: false, department: null, person: null })).toBe(false);
    expect(websiteOnPhoneAllowed({ role: true, department: null, person: null })).toBe(true);
    expect(websiteOnPhoneAllowed({ role: null, department: null, person: null })).toBe(true);
    expect(phoneWebSource({ role: false, department: null, person: null })).toBe("role");
  });
  it("lets the department override the role", () => {
    expect(websiteOnPhoneAllowed({ role: true, department: false, person: null })).toBe(false);
    expect(websiteOnPhoneAllowed({ role: false, department: true, person: null })).toBe(true);
    expect(phoneWebSource({ role: true, department: false, person: null })).toBe("department");
  });
  it("lets a person's own setting override both", () => {
    expect(websiteOnPhoneAllowed({ role: false, department: false, person: true })).toBe(true);
    expect(websiteOnPhoneAllowed({ role: true, department: true, person: false })).toBe(false);
    expect(phoneWebSource({ role: true, department: true, person: false })).toBe("person");
  });
  it("stores follow / app only / allowed as empty / false / true", () => {
    for (const c of ["follow", "app", "allow"] as const) expect(choiceOf(valueOf(c))).toBe(c);
    expect(valueOf("follow")).toBeNull();
  });
});
