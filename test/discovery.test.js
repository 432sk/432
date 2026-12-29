const assert = require("node:assert/strict");
const test = require("node:test");

const discovery = require("../server/handlers/discovery.handler");

const { categorySlug, parsePaidFilter, selectedSubcategorySlugs } = discovery.__testing;

test("directory category names produce stable public slugs", () => {
	assert.equal(categorySlug("Artificial Intelligence"), "artificial-intelligence");
	assert.equal(categorySlug("Do-It-Yourself (DIY)"), "do-it-yourself-diy");
});

test("public paid filters accept numeric and boolean query values", () => {
	assert.equal(parsePaidFilter("0"), false);
	assert.equal(parsePaidFilter("false"), false);
	assert.equal(parsePaidFilter("1"), true);
	assert.equal(parsePaidFilter("true"), true);
	assert.equal(parsePaidFilter("invalid"), null);
});

test("directory subcategory filters accept multiple unique slugs", () => {
	assert.deepEqual(selectedSubcategorySlugs(["Science Fiction", "rock", "Science Fiction"]), [
		"science-fiction",
		"rock"
	]);
	assert.deepEqual(selectedSubcategorySlugs("fiction,history,fiction"), ["fiction", "history"]);
});
