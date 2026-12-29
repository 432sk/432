const { Router } = require("express");

const validators = require("../handlers/validators.handler");
const helpers = require("../handlers/helpers.handler");
const domains = require("../handlers/domains.handler");
const asyncHandler = require("../utils/asyncHandler");
const locals = require("../handlers/locals.handler");
const auth = require("../handlers/auth.handler");

const router = Router();

router.get(
  "/admin",
  locals.viewTemplate("partials/admin/error"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  helpers.parseQuery,
  asyncHandler(domains.getAdmin)
);

router.post(
  "/",
  locals.viewTemplate("partials/settings/domain/add_form"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  auth.proFeature("custom_domains"),
  validators.addDomain,
  asyncHandler(helpers.verify),
  asyncHandler(domains.add)
);

router.post(
  "/admin",
  locals.viewTemplate("partials/admin/dialog/add_domain"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.addDomainAdmin,
  asyncHandler(helpers.verify),
  asyncHandler(domains.addAdmin)
);

router.delete(
  "/:id",
  locals.viewTemplate("partials/settings/domain/delete"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  validators.removeDomain,
  asyncHandler(helpers.verify),
  asyncHandler(domains.remove)
);

router.delete(
  "/admin/:id",
  locals.viewTemplate("partials/admin/dialog/delete_domain"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.removeDomainAdmin,
  asyncHandler(helpers.verify),
  asyncHandler(domains.removeAdmin)
);

router.post(
  "/admin/ban/:id",
  locals.viewTemplate("partials/admin/dialog/ban_domain"),
  asyncHandler(auth.apikey),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  validators.banDomain,
  asyncHandler(helpers.verify),
  asyncHandler(domains.ban)
);

module.exports = router;
