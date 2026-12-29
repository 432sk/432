const { Router } = require("express");

const validators = require("../handlers/validators.handler");
const helpers = require("../handlers/helpers.handler");
const asyncHandler = require("../utils/asyncHandler");
const locals = require("../handlers/locals.handler");
const auth = require("../handlers/auth.handler");
const user = require("../handlers/users.handler");

const router = Router();

// Regular user routes
router.get(
  "/",
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(user.get)
);

router.post(
	"/preferences/adult",
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(user.updateAdultPreference)
);

router.post(
  "/apikey",
  locals.viewTemplate("partials/settings/apikey"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  helpers.rateLimit({ window: 60, limit: 10 }),
  asyncHandler(auth.generateApiKey)
);

router.delete(
  "/apikey/:id",
  locals.viewTemplate("partials/settings/apikey"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.deleteApiKey)
);

router.delete(
  "/",
  locals.viewTemplate("partials/settings/delete_account"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(user.remove)
);

// Admin routes
router.get(
  "/admin",
  locals.viewTemplate("partials/admin/error"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  helpers.parseQuery,
  asyncHandler(user.getAdmin)
);

router.post(
  "/admin",
  locals.viewTemplate("partials/admin/dialog/create_user"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.createUser,
  asyncHandler(helpers.verify),
  asyncHandler(user.create)
);

router.delete(
  "/admin/:id",
  locals.viewTemplate("partials/admin/dialog/delete_user"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.deleteUserByAdmin,
  asyncHandler(helpers.verify),
  asyncHandler(user.removeByAdmin)
);

router.post(
  "/admin/ban/:id",
  locals.viewTemplate("partials/admin/dialog/ban_user"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.banUser,
  asyncHandler(helpers.verify),
  asyncHandler(user.ban)
);

router.post(
	"/admin/pro/:id/grant",
	locals.viewTemplate("partials/admin/dialog/grant_pro"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(auth.admin),
	asyncHandler(user.grantPro)
);

router.post(
	"/admin/pro/:id/suspend",
	locals.viewTemplate("partials/admin/dialog/suspend_pro"),
	asyncHandler(auth.apikey),
	asyncHandler(auth.jwt),
	asyncHandler(auth.admin),
	asyncHandler(user.suspendPro)
);

module.exports = router;
