const { Router } = require("express");

const helpers = require("../handlers/helpers.handler");
const asyncHandler = require("../utils/asyncHandler");
const locals = require("../handlers/locals.handler");
const auth = require("../handlers/auth.handler");

const router = Router();

router.all(["/login", "/register"], (req, res) => {
  res.status(404).send({ error: "Email and password authentication is disabled." });
});

router.post(
  "/logout",
  asyncHandler(auth.logout)
);

router.get(
  "/logout",
  asyncHandler(auth.logout)
);

router.post(
  "/apikey",
  locals.viewTemplate("partials/settings/apikey"),
  asyncHandler(auth.jwt),
  helpers.rateLimit({ window: 60, limit: 10 }),
  asyncHandler(auth.generateApiKey)
);

router.delete(
  "/apikey/:id",
  locals.viewTemplate("partials/settings/apikey"),
  asyncHandler(auth.jwt),
  asyncHandler(auth.deleteApiKey)
);

router.post(
  "/apikey/:id/regenerate",
  locals.viewTemplate("partials/settings/apikey"),
  asyncHandler(auth.jwt),
  helpers.rateLimit({ window: 60, limit: 10 }),
  asyncHandler(auth.regenerateApiKey)
);

router.use((req, res) => {
	res.status(404).json({ error: "Unknown authentication endpoint." });
});

module.exports = router;
