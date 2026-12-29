const { Router } = require("express");

const cloudflare = require("../handlers/cloudflare.handler");
const asyncHandler = require("../utils/asyncHandler");
const auth = require("../handlers/auth.handler");

const router = Router();

router.get(
  "/authorize/:id",
  asyncHandler(auth.jwt),
  asyncHandler(cloudflare.authorize)
);

router.get(
  "/callback",
  asyncHandler(cloudflare.callback)
);

module.exports = router;
