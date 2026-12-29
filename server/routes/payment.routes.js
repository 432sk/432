const { Router } = require("express");

const helpers = require("../handlers/helpers.handler");
const locals = require("../handlers/locals.handler");
const payments = require("../handlers/payments.handler");
const asyncHandler = require("../utils/asyncHandler");
const auth = require("../handlers/auth.handler");

const router = Router();

router.get(
	"/admin",
	locals.viewTemplate("partials/admin/error"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(auth.admin),
	helpers.parseQuery,
	asyncHandler(payments.getAdmin)
);

module.exports = router;
