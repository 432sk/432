const assert = require("node:assert/strict");
const test = require("node:test");

const { __proMembership } = require("../server/handlers/users.handler");

test("admin Pro grant defaults to one calendar month", () => {
	const now = new Date("2026-01-15T10:00:00.000Z");
	assert.equal(
		__proMembership.getDefaultProExpiration(now).toISOString(),
		"2026-02-15T10:00:00.000Z"
	);
});

test("admin Pro grant handles the end of a month", () => {
	const now = new Date("2026-01-31T10:00:00.000Z");
	assert.equal(
		__proMembership.getDefaultProExpiration(now).toISOString(),
		"2026-02-28T10:00:00.000Z"
	);
});

test("admin Pro membership dates reject invalid values", () => {
	assert.throws(
		() => __proMembership.parseMembershipDate("not-a-date", new Date()),
		/valid date and time/
	);
});
