const { Router } = require("express");
const cors = require("cors");

const validators = require("../handlers/validators.handler");
const helpers = require("../handlers/helpers.handler");
const asyncHandler = require("../utils/asyncHandler");
const locals = require("../handlers/locals.handler");
const link = require("../handlers/links.handler");
const auth = require("../handlers/auth.handler");
const env = require("../env");

const router = Router();

router.get(
	"/payment-formats",
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(async (req, res) => {
		const utils = require("../utils");
		if (!utils.hasProAccess(req.user)) throw new utils.CustomError("Gateways are available with Pro.", 403);
		const { getFormats } = require("../utils/payment-formats");
		res.set("Cache-Control", "no-store");
		res.json({ formats: await getFormats(req.query.target) });
	})
);

router.get(
  "/",
  locals.viewTemplate("partials/links/table"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  helpers.parseQuery,
  asyncHandler(link.get)
);

router.get(
  "/admin",
  locals.viewTemplate("partials/admin/error"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  helpers.parseQuery,
  asyncHandler(link.getAdmin)
);

router.post(
  "/",
  cors(),
  locals.viewTemplate("partials/shortener"),
  asyncHandler(auth.apikey),
  asyncHandler(env.DISALLOW_ANONYMOUS_LINKS ? auth.jwt : auth.jwtLoose),
  locals.createLink,
  helpers.rateLimit({
		always: true,
		window: helpers.LINK_CREATION_RATE_LIMITS.anonymous.window,
		limit: helpers.LINK_CREATION_RATE_LIMITS.anonymous.limit,
		keyGenerator: helpers.getLinkCreationRateLimitKey,
		message: helpers.LINK_CREATION_RATE_LIMIT_MESSAGE,
		skip: req => !!req.user
  }),
  helpers.rateLimit({
		always: true,
		window: helpers.LINK_CREATION_RATE_LIMITS.free.window,
		limit: helpers.getLinkCreationLimit,
		keyGenerator: helpers.getLinkCreationRateLimitKey,
		message: helpers.LINK_CREATION_RATE_LIMIT_MESSAGE,
		skip: req => !req.user
  }),
  validators.createLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.create)
);

router.patch(
  "/:id/favorite",
  locals.viewTemplate("partials/links/table"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  auth.proFeature("favorites"),
  validators.favoriteLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.favorite)
);

router.patch(
  "/:id",
  locals.viewTemplate("partials/links/edit"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  locals.editLink,
  validators.editLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.edit)
);

router.patch(
  "/admin/:id",
	locals.viewTemplate("partials/admin/links/edit"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  locals.editLink,
  validators.editLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.editAdmin)
);

router.delete(
  "/:id",
  locals.viewTemplate("partials/links/dialog/delete"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  validators.deleteLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.remove)
);

router.get(
  "/lookup/:address",
  validators.lookupLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.lookup)
);

router.post(
  "/lookup/:address/protected",
  helpers.rateLimit({ window: 60, limit: 10 }),
  validators.lookupProtected,
  asyncHandler(helpers.verify),
  asyncHandler(link.lookupProtected)
);

router.post(
  "/admin/ban/:id",
  locals.viewTemplate("partials/links/dialog/ban"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.banLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.ban)
);

router.get(
  "/:id/stats",
  locals.viewTemplate("partials/stats"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  auth.proFeature("stats"),
  validators.getStats,
  asyncHandler(helpers.verify),
  asyncHandler(link.stats)
);

router.post(
  "/:id/protected",
  locals.viewTemplate("partials/protected/form"),
  locals.protected,
  helpers.rateLimit({ window: 60, limit: 10 }),
  validators.redirectProtected,
  asyncHandler(helpers.verify),
  asyncHandler(link.redirectProtected)
);

router.post(
  "/report",
  locals.viewTemplate("partials/report/form"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  auth.featureAccess([env.MAIL_ENABLED]),
  link.reportFormLocals,
  validators.reportLink,
  asyncHandler(helpers.verify),
  asyncHandler(link.report)
);

router.get(
  "/report/lookup",
  locals.viewTemplate("partials/report/link_status"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwtLoose),
  asyncHandler(link.reportLookup)
);


module.exports = router;
