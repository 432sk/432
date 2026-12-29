const assert = require("node:assert/strict");
const test = require("node:test");

const auth = require("../server/handlers/auth.handler");

test("generated API keys use the 432 public key prefix", () => {
	const key = auth.generateApiKeySecret();

	assert.match(key, /^432pk-[0-9a-f-]{36}$/);
});
