const { Router } = require("express");
const asyncHandler = require("../utils/asyncHandler");
const discovery = require("../handlers/discovery.handler");
const auth = require("../handlers/auth.handler");

const router = Router();
router.use(asyncHandler(auth.jwtLoose));
router.get("/fresh", (req, res) => {
	const queryString = new URLSearchParams(req.query).toString();
	res.redirect(301, `${req.baseUrl}/latest${queryString ? `?${queryString}` : ""}`);
});
router.get("/latest", asyncHandler(discovery.fresh));
router.get("/directory", asyncHandler(discovery.categories));
router.get("/directory/:category", asyncHandler(discovery.directory));

module.exports = router;
