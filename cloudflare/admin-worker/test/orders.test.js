import test from "node:test";
import assert from "node:assert/strict";
import { validateOrderPayload, ORDER_STATUSES } from "../src/orders.js";

const valid = {
  fullName: "نام آزمایشی فارسی",
  phone: "+989121234567",
  socialPlatform: "telegram",
  socialHandle: "test_user",
  projectType: "poster",
  formatKind: "poster",
  formatValue: "A4-vertical",
  description: "طراحی پوستر برای یک رویداد فرهنگی با جزئیات کامل و توضیحات مورد نیاز پروژه",
  budget: 1500000,
  deadline: "2027-01-15",
  privacyAccepted: true
};

test("accepts a complete poster order with an Iranian +98 mobile number", () => {
  const value = validateOrderPayload(valid, new Date("2026-12-27T00:00:00Z"));
  assert.equal(value.phone_e164, "+989121234567");
  assert.equal(validateOrderPayload({ ...valid, phone: "+982112345678" }, new Date("2026-12-27T00:00:00Z")).phone_e164, "+982112345678");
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

test("enforces Persian-only names over five characters and English handles starting with a letter", () => {
  const now = new Date("2026-12-27T00:00:00Z");
  for (const fullName of ["Ali Smith", "محمد", "محمد123"]) {
    assert.throws(() => validateOrderPayload({ ...valid, fullName }, now), /invalid_name/);
  }
  for (const socialHandle of ["abcde", "1abcdef", "کاربر۱۲۳", "abc-def"]) {
    assert.throws(() => validateOrderPayload({ ...valid, socialHandle }, now), /invalid_social_contact/);
  }
  assert.equal(validateOrderPayload({ ...valid, socialHandle: "Asfiyae_1" }, now).social_handle, "Asfiyae_1");
});

test("requires more than 50 Persian-character description and rejects Latin text", () => {
  const now = new Date("2026-12-27T00:00:00Z");
  assert.throws(() => validateOrderPayload({ ...valid, description: "توضیحات کوتاه" }, now), /invalid_description/);
  assert.throws(() => validateOrderPayload({ ...valid, description: "This is a long English description that should not be accepted by the form" }, now), /invalid_description/);
  const description = "این توضیحات فارسی برای بررسی سفارش نوشته شده و بیش از پنجاه نویسه دارد و جزئیات لازم را شرح می دهد";
  assert.ok(validateOrderPayload({ ...valid, description }, now).description.length > 50);
});
