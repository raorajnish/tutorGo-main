import assert from "node:assert/strict";
import test from "node:test";
import { istDateTimeToIso } from "../../frontend/src/lib/format.js";

test("maintenance wall-clock selection resolves to IST independently of browser timezone", () => {
  assert.equal(istDateTimeToIso("2026-11-15T09:30"), "2026-11-15T04:00:00.000Z");
  assert.equal(istDateTimeToIso("2026-10-04T00:15"), "2026-10-03T18:45:00.000Z");
  assert.equal(istDateTimeToIso("2028-02-29T23:59"), "2028-02-29T18:29:00.000Z");
});

test("partial, invalid-calendar and invalid-time selections cannot schedule maintenance", () => {
  for (const value of ["", "2026-11-15", "2026-02-29T10:00", "2026-02-30T10:00", "2026-11-15T24:00", "2026-11-15T12:60", "2026-13-01T10:00"])
    assert.equal(istDateTimeToIso(value), null, value);
});
