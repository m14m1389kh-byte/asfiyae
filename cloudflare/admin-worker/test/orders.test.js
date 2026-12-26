import test from "node:test";
import assert from "node:assert/strict";
import { validateOrderPayload, ORDER_STATUSES } from "../src/orders.js";

const valid = {
  fullName: "آزمایشی",
  phone: "+989121234567",
  socialPlatform: "telegram",
  socialHandle: "test_user",
  projectType: "poster",
  formatKind: "poster",
  formatValue: "A4-vertical",
  description: "طراحی پوستر برای یک رویداد فرهنگی",
  budget: 1500000,
  deadline: "2027-01-15",
  privacyAccepted: true
};

test("accepts a complete poster order with an Iranian +98 mobile number", () => {
  const value = validateOrderPayload(valid, new Date("2026-12-27T00:00:00Z"));
  assert.equal(value.phone_e164, "+989121234567");\n  assert.equal(validateOrderPayload({ ...valid, phone: "+982112345678" }, new Date("2026-12-27T00:00:00Z")).phone_e164, "+982112345678");
  assert.equal(value.format_value, "A4-vertical");
  assert.equal(value.budget, "1500000");
});

test("rejects phone numbers without +98, with a leading zero, or the wrong digit count", () => {
  for (const phone of ["09121234567", "+98912123456", "+9891212345678", "+980212345678"]) {
    assert.throws(() => validateOrderPayload({ ...valid, phone }, new Date("2026-12-27T00:00:00Z")), /invalid_phone/);
  }
});

test("requires privacy consent, budget, and a non-past delivery date", () => {
  assert.throws(() => validateOrderPayload({ ...valid, privacyAccepted: false }, new Date("2026-12-27T00:00:00Z")), /privacy_required/);
  assert.throws(() => validateOrderPayload({ ...valid, budget: 0 }, new Date("2026-12-27T00:00:00Z")), /invalid_budget/);
  assert.throws(() => validateOrderPayload({ ...valid, deadline: "2026-12-26" }, new Date("2026-12-27T00:00:00Z")), /invalid_deadline/);
  assert.throws(() => validateOrderPayload({ ...valid, deadline: "2027-02-31" }, new Date("2026-12-27T00:00:00Z")), /invalid_deadline/);
});

test("requires poster sizes or valid custom dimensions", () => {
  assert.throws(() => validateOrderPayload({ ...valid, formatValue: "poster" }, new Date("2026-12-27T00:00:00Z")), /invalid_format/);
  const custom = validateOrderPayload({ ...valid, formatValue: "custom", width: 21, height: 29.7, unit: "cm" }, new Date("2026-12-27T00:00:00Z"));
  assert.equal(custom.custom_unit, "cm");
});

test("video orders use aspect formats and pixel dimensions for custom ratios", () => {
  const custom = validateOrderPayload({ ...valid, projectType: "ai_video", formatKind: "aspect", formatValue: "custom", width: 1080, height: 1920, unit: "px" }, new Date("2026-12-27T00:00:00Z"));
  assert.equal(custom.format_value, "custom");
  assert.throws(() => validateOrderPayload({ ...valid, projectType: "editing", formatKind: "aspect", formatValue: "custom", width: 1080, height: 1920, unit: "cm" }, new Date("2026-12-27T00:00:00Z")), /invalid_dimensions/);
});

test("only the six supported admin statuses are valid", () => {
  assert.deepEqual(ORDER_STATUSES, ["new","reviewing","contact_needed","accepted","completed","rejected"]);
});
