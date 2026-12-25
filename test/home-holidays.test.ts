import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { homeHolidayAt } from "../web/home-holidays.ts";

const CHRISTMAS_START = Date.parse("2026-12-23T16:00:00Z");
const CHRISTMAS_END = Date.parse("2026-12-26T16:00:00Z");
const NEW_YEAR_START = Date.parse("2026-12-30T16:00:00Z");
const NEW_YEAR_END = Date.parse("2027-01-02T16:00:00Z");

test("holiday themes switch at Beijing midnight and return to the default between windows", () => {
	assert.equal(homeHolidayAt(CHRISTMAS_START - 1).theme, undefined);
	assert.equal(homeHolidayAt(CHRISTMAS_START - 1).nextChange, CHRISTMAS_START);
	assert.equal(homeHolidayAt(CHRISTMAS_START).theme?.id, "christmas");
	assert.equal(homeHolidayAt(CHRISTMAS_END - 1).theme?.id, "christmas");
	assert.equal(homeHolidayAt(CHRISTMAS_END - 1).nextChange, CHRISTMAS_END);
	assert.equal(homeHolidayAt(CHRISTMAS_END).theme, undefined);
	assert.equal(homeHolidayAt(CHRISTMAS_END).nextChange, NEW_YEAR_START);
	assert.equal(homeHolidayAt(NEW_YEAR_START - 1).theme, undefined);
	assert.equal(homeHolidayAt(NEW_YEAR_START).theme?.id, "new-year");
	assert.equal(homeHolidayAt(NEW_YEAR_END - 1).theme?.id, "new-year");
	assert.equal(homeHolidayAt(NEW_YEAR_END - 1).nextChange, NEW_YEAR_END);
	assert.equal(homeHolidayAt(NEW_YEAR_END).theme, undefined);
	assert.equal(homeHolidayAt(NEW_YEAR_END).nextChange, undefined);
	assert.equal(homeHolidayAt(Date.parse("2027-12-25")).theme, undefined);
});

test("each holiday uses a lightweight local WebP", () => {
	for (const instant of [CHRISTMAS_START, NEW_YEAR_START]) {
		const theme = homeHolidayAt(instant).theme;
		assert.ok(theme);
		const bytes = readFileSync(new URL(`../public${theme.wallpaper}`, import.meta.url));
		assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
		assert.ok(bytes.length < 220 * 1024, `${theme.wallpaper} should remain lightweight`);
	}
});
