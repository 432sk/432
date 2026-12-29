const { Router } = require("express");

const asyncHandler = require("../utils/asyncHandler");
const coreport = require("../handlers/coreport.handler");

const auth = require("../handlers/auth.handler");
const links = require("../handlers/links.handler");
const helpers = require("../handlers/helpers.handler");

const router = Router();
const limit = helpers.rateLimit({ window: 60, limit: 20, always: true });

router.post("/pro", limit, asyncHandler(auth.jwtPage), asyncHandler(coreport.pro));
router.post("/links/:id", limit, asyncHandler(links.checkoutPaidLink));
router.post("/webhook", asyncHandler(coreport.webhook));

module.exports = router;
