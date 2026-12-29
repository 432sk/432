const { Router } = require("express");

const asyncHandler = require("../utils/asyncHandler");
const auth = require("../handlers/auth.handler");
const helpers = require("../handlers/helpers.handler");
const locals = require("../handlers/locals.handler");
const refunds = require("../handlers/refunds.handler");
const validators = require("../handlers/validators.handler");

const router = Router();

router.get(
	"/lookup",
	locals.viewTemplate("partials/refunds/link_status"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(refunds.lookup)
);

router.post(
	"/",
	locals.viewTemplate("partials/refunds/form"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	refunds.formLocals,
	validators.refundRequest,
	asyncHandler(helpers.verify),
	asyncHandler(refunds.create)
);

router.get(
	"/admin",
	locals.viewTemplate("partials/admin/error"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(auth.admin),
	helpers.parseQuery,
	asyncHandler(refunds.getAdmin)
);

router.get(
	"/admin/:id",
	locals.viewTemplate("partials/admin/refunds/detail"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(auth.admin),
	asyncHandler(refunds.getAdminDetail)
);

module.exports = router;
