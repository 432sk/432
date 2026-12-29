const assert = require("node:assert/strict");
const test = require("node:test");

const helpers = require("../server/handlers/helpers.handler");

test("link creation limits anonymous users to one link per window", () => {
	assert.equal(helpers.getLinkCreationLimit({}), 1);
});

test("anonymous link creation uses a ten-second window", () => {
	assert.deepEqual(helpers.LINK_CREATION_RATE_LIMITS.anonymous, {
		limit: 1,
		window: 10
	});
});

test("link creation limits signed-in free users to ten links per second", () => {
	assert.equal(helpers.getLinkCreationLimit({
		user: { id: 1, pro_status: "free", pro_expires_at: null }
	}), 10);
});

test("link creation limits signed-in Pro users to one thousand links per second", () => {
	assert.equal(helpers.getLinkCreationLimit({
		user: {
			id: 2,
			pro_status: "pro",
			pro_expires_at: new Date(Date.now() + 60_000).toISOString()
		}
	}), 1000);
});

test("link creation rate-limit keys separate accounts and anonymous addresses", () => {
	assert.equal(
		helpers.getLinkCreationRateLimitKey({ user: { id: 42 }, ip: "127.0.0.1" }),
		"user:42"
	);
	assert.equal(
		helpers.getLinkCreationRateLimitKey({ ip: "127.0.0.1" }),
		"ip:127.0.0.1"
	);
});
