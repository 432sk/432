const assert = require("node:assert/strict");
const test = require("node:test");

const linkRoutes = require("../server/routes/link.routes");

function getRoute(path, method) {
  return linkRoutes.stack.find(layer => (
    layer.route?.path === path &&
    layer.route.methods[method]
  ))?.route;
}

test("protected link password unlock route has rate limiting", () => {
  const route = getRoute("/:id/protected", "post");
  assert.ok(route, "protected link route should exist");

  assert.ok(
    route.stack.some(layer => layer.handle.isRateLimitMiddleware),
    "protected link password route should include rate limit middleware"
  );
});
