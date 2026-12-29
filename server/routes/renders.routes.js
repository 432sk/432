const { Router } = require("express");

const helpers = require("../handlers/helpers.handler");
const admin = require("../handlers/admin.handler");
const renders = require("../handlers/renders.handler");
const asyncHandler = require("../utils/asyncHandler");
const locals = require("../handlers/locals.handler");
const auth = require("../handlers/auth.handler");
const env = require("../env");
const discovery = require("../handlers/discovery.handler");

const router = Router();

// pages
router.get(
  "/",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.homepage)
);

router.get(
  "/links",
  asyncHandler(auth.jwtPage),
  asyncHandler(locals.user),
  asyncHandler(renders.links)
);

router.get("/fresh", (req, res) => {
  const queryString = new URLSearchParams(req.query).toString();
  res.redirect(301, `/latest${queryString ? `?${queryString}` : ""}`);
});
router.get("/latest", asyncHandler(auth.jwtLoosePage), asyncHandler(locals.user), asyncHandler(discovery.fresh));
router.get("/directory", asyncHandler(auth.jwtLoosePage), asyncHandler(locals.user), asyncHandler(discovery.categories));
router.get("/directory/:category", asyncHandler(auth.jwtLoosePage), asyncHandler(locals.user), asyncHandler(discovery.directory));

router.get(
  "/login",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.login)
);

router.get(
  "/logout",
  asyncHandler(renders.logout)
);

router.get(
  "/404",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.notFound)
);

router.get(
  "/settings",
  asyncHandler(auth.jwtPage),
  asyncHandler(locals.user),
  asyncHandler(renders.settings)
);

router.get(
  "/admin",
  asyncHandler(auth.jwtPage),
  asyncHandler(auth.admin),
  asyncHandler(locals.user),
  asyncHandler(admin.page)
);

router.get(
  "/stats",
  asyncHandler(auth.jwtPage),
  auth.proFeature("stats"),
  asyncHandler(locals.user),
  asyncHandler(renders.stats)
);

router.get(
  "/pro",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.pro)
);

router.get(
	"/faq",
	asyncHandler(auth.jwtLoosePage),
	asyncHandler(locals.user),
	asyncHandler(renders.faq)
);

router.get(
  "/banned",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.banned)
);

router.get(
  "/report",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.report)
);

router.get(
  "/terms",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.terms)
);

router.get(
  "/privacy",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.privacy)
);

router.get(
  "/refunds",
  asyncHandler(auth.jwtLoosePage),
  asyncHandler(locals.user),
  asyncHandler(renders.refunds)
);

// partial renders
router.get(
  "/confirm-link-delete",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(renders.confirmLinkDelete)
);

router.get(
  "/confirm-link-ban",
  locals.noLayout,
  locals.viewTemplate("partials/links/dialog/message"),
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.confirmLinkBan)
);

router.get(
  "/confirm-user-delete",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.confirmUserDelete)
);

router.get(
  "/confirm-user-ban",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.confirmUserBan)
);

router.get(
	"/manage-user-pro",
	locals.noLayout,
	asyncHandler(auth.jwt),
	asyncHandler(auth.admin),
	asyncHandler(renders.manageUserPro)
);

router.get(
  "/create-user",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.createUser)
);

router.get(
  "/add-domain",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.addDomainAdmin)
);


router.get(
  "/confirm-domain-ban",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.confirmDomainBan)
);


router.get(
  "/confirm-domain-delete-admin",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.confirmDomainDeleteAdmin)
);

router.get(
  "/link/edit/:id",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(renders.linkEdit)
);

router.get(
  "/admin/link/edit/:id",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(auth.admin),
  asyncHandler(renders.linkEditAdmin)
);

router.get(
  "/add-domain-form",
  locals.noLayout,
  asyncHandler(auth.jwt),
  asyncHandler(renders.addDomainForm)
);

router.get(
  "/confirm-domain-delete",
  locals.noLayout,
  locals.viewTemplate("partials/settings/domain/delete"),
  asyncHandler(auth.jwt),
  asyncHandler(renders.confirmDomainDelete)
);

router.get(
  "/get-report-email",
  locals.noLayout,
  locals.viewTemplate("partials/report/email"),
  asyncHandler(renders.getReportEmail)
);

router.get(
  "/get-support-email",
  locals.noLayout,
  locals.viewTemplate("partials/support_email"),
  asyncHandler(renders.getSupportEmail)
);

module.exports = router;
