import { describe, expect, it } from "vitest";

import { newPasswordError } from "@/lib/caserace/password";

describe("new password rule", () => {
  it("rejects passwords shorter than 8 characters", () => {
    expect(newPasswordError("1234567", "1234567")).toMatch(/en az 8/);
  });
  it("rejects a confirmation that differs", () => {
    expect(newPasswordError("12345678", "12345679")).toMatch(/aynı değil/);
  });
  it("accepts 8 matching characters", () => {
    expect(newPasswordError("12345678", "12345678")).toBeNull();
  });
});
