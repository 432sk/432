const coreport = require("../coreport");

const query = require("../queries");
const betterAuth = require("../better-auth");
const utils = require("../utils");
const env = require("../env");
const { ABUSE_SUBJECTS } = require("../consts");
const { LINK_CREATION_RATE_LIMITS } = require("./helpers.handler");

/**
*
* PAGES
*
**/

function getAuthErrorMessage(error) {
	return error ? String(error).trim().replace(/_/g, " ") : null;
}

async function homepage(req, res) {
  if (env.DISALLOW_ANONYMOUS_LINKS && !req.user) {
    const search = req.query.error ? `?error=${encodeURIComponent(req.query.error)}` : "";
    res.redirect(`/login${search}`);
    return;
  }

  const isPro = utils.hasProAccess(req.user);
  const userDomains = req.user ? await query.domain.get({ user_id: req.user.id }) : [];
  const userDomainObjs = userDomains.map(d => ({ domain: d.address, custom: true }));

  const additionalDomains = [
	...utils.getGenericAdditionalDomains(),
	...(isPro ? utils.getProtocolDomains().map(item => item.domain) : [])
  ];
  const envDomainObjs = additionalDomains.map(address => {
	const protocol = utils.getAdditionalDomainProtocol(address);
	return {
		domain: address,
		...(protocol && { protocol })
	};
  });

  const allDomains = [...userDomainObjs, ...envDomainObjs].sort((a, b) => a.domain.localeCompare(b.domain));

  res.render("homepage", {
    title: "URL shortener",
    domains: allDomains,
    default_domain: env.DEFAULT_DOMAIN,
    error: getAuthErrorMessage(req.query.error),
    show_advanced: req.query.show_advanced === "true"
  });
}

function links(req, res) {
  res.render("links", {
    title: "My links"
  });
}

async function login(req, res) {
  const returnTo = ["/links", "/settings", "/admin", "/pro", "/refunds", "/report"].includes(req.query.returnTo)
    ? req.query.returnTo
    : null;

  if (req.user) {
    res.redirect(returnTo || "/");
    return;
  }

  res.render("login", {
    title: "Sign in",
		auth_origin: new URL(betterAuth.getBaseURL()).origin,
    error: getAuthErrorMessage(req.query.error),
    return_to: returnTo
  });
}

function logout(req, res) {
  utils.deleteCurrentToken(res);
  res.redirect("/api/auth/logout");
}

function notFound(req, res) {
  res.status(404).render("404", {
    title: "404 - Not found"
  });
}

async function settings(req, res) {
  const apiKeys = await query.apiKey.getByUser(req.user.id);
  const domains = await query.domain.get({ user_id: req.user.id });
  const isPro = utils.hasProAccess(req.user);
  const proExpiresAt = req.user.pro_expires_at ? new Date(req.user.pro_expires_at) : null;

  res.render("settings", {
    title: "Settings",
    domains: domains.map(d => ({
      ...d,
      domain: d.address,
      id: d.uuid,
      custom: true
    })).sort((a, b) => a.domain.localeCompare(b.domain)),
    domain_count: domains.length,
    domain_limit: utils.customDomainLimit,
    api_keys: apiKeys,
    api_key_count: apiKeys.length,
		api_key_in_grace: utils.isInProGracePeriod(req.user),
    api_key_limit: utils.getApiKeyLimit(req.user),
    api_key_can_create: apiKeys.length < utils.getApiKeyLimit(req.user),
    api_key_description_suggestion: utils.generateApiKeyDescription(),
    is_pro: isPro,
	adult_content_enabled: !!req.user.adult_content_enabled,
    pro_expires_at_label: proExpiresAt
      ? proExpiresAt.toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })
      : null,
  });
}

function stats(req, res) {
  res.render("stats", {
    title: "Stats",
    id: req.query.id
  });
}

function formatDate(date) {
  if (!date) return null;

  return date.toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });
}

async function pro(req, res) {
	const receipt = req.user && await coreport.receipt(req, res, { user_id: req.user.id });

  const isPro = utils.hasProAccess(req.user);
  const proExpiresAt = req.user?.pro_expires_at ? new Date(req.user.pro_expires_at) : null;
  const isAdminPro = isPro && utils.isAdmin(req.user);
  const isPaidPro = isPro && !isAdminPro;
	const canPay = !!req.user && !isAdminPro && coreport.available();

  res.render("pro", {
    title: "Pro Subscription",
    is_pro: isPro,
    is_admin_pro: isAdminPro,
    is_paid_pro: isPaidPro,
    pro_expires_at_label: proExpiresAt
      ? formatDate(proExpiresAt)
      : null,
    pro_subscribed_at_label: req.user?.pro_started_at
      ? formatDate(new Date(req.user.pro_started_at))
      : null,
		coreport_can_pay: canPay,
		coreport_pending: !!receipt && !receipt.transaction_id,
		coreport_confirmed: receipt?.transaction_id ? utils.formatCurrency(receipt.amount, receipt.currency) : null,
		coreport_term_days: receipt?.pro_term_days,
  });
}

function faq(req, res) {
	// Only show examples that buy the exact duration at two-decimal checkout precision.
	const cents = Math.round(env.PRO_PRICE * 100);
	const examples = [1, 15, 30, 90]
		.filter(days => (cents * days) % coreport.MONTH_DAYS === 0)
		.map(days => ({
			period: days === 1 ? "1 day" : `${days} days`,
			amount: utils.formatCurrency((cents * days / coreport.MONTH_DAYS) / 100, coreport.CURRENCY)
		}));
	const { annual } = res.locals.pro_plans;
	examples.push({
		period: `${annual.days} days · Yearly`,
		amount: utils.formatCurrency(annual.price, coreport.CURRENCY)
	});

	res.render("faq", {
		title: "Frequently asked questions",
		price_examples: examples,
		late_payment_example: env.PRO_GRACE_PERIOD_DAYS > 3,
		notice_days: env.CLOUDFLARE_EMAIL_ENABLED && env.PRO_EXPIRATION_NOTICE_DAYS,
		allow_anonymous: !env.DISALLOW_ANONYMOUS_LINKS,
		domain_limit: utils.customDomainLimit,
		api_key_limits: utils.API_KEY_LIMITS,
		creation_limits: LINK_CREATION_RATE_LIMITS,
		pro_rate: LINK_CREATION_RATE_LIMITS.pro.limit.toLocaleString("en-US"),
	});
}

async function banned(req, res) {
  res.render("banned", {
    title: "Banned link",
  });
}

async function report(req, res) {
  if (!env.REPORT_EMAIL) {
    res.redirect("/");
    return;
  }
  res.render("report", {
    title: "Report abuse",
    abuse_subjects: ABUSE_SUBJECTS.map(subject => ({ subject })),
  });
}

async function terms(req, res) {
  res.render("terms", {
    title: "Terms of Service",
  });
}

async function privacy(req, res) {
  res.render("privacy", {
    title: "Privacy Policy",
  });
}

async function refunds(req, res) {
  res.render("refunds", {
    title: "Refunds"
  });
}

/**
*
* PARTIALS
*
**/

async function confirmLinkDelete(req, res) {
  const link = await query.link.find({
    uuid: req.query.id,
    ...(!utils.isAdmin(req.user) && { user_id: req.user.id })
  });
  if (!link) {
    return res.render("partials/links/dialog/message", {
      layout: false,
      message: "Could not find the link."
    });
  }
  res.render("partials/links/dialog/delete", {
    layout: false,
    link: utils.getShortURL(link.address, link.domain || link.domain_name).link,
    id: link.uuid
  });
}

async function confirmLinkBan(req, res) {
  const link = await query.link.find({
    uuid: req.query.id,
    ...(!utils.isAdmin(req.user) && { user_id: req.user.id })
  });
  if (!link) {
    return res.render("partials/links/dialog/message", {
      message: "Could not find the link."
    });
  }
  res.render("partials/links/dialog/ban", {
		hasOwner: !!link.user_id,
		isWeb: /^https?:\/\//i.test(link.target),
    link: utils.getShortURL(link.address, link.domain || link.domain_name).link,
    id: link.uuid
  });
}

async function confirmUserDelete(req, res) {
  const user = await query.user.find({ id: req.query.id });
  if (!user) {
    return res.render("partials/admin/dialog/message", {
      layout: false,
      message: "Could not find the user."
    });
  }
  res.render("partials/admin/dialog/delete_user", {
    layout: false,
    email: user.email,
    id: user.id
  });
}

async function confirmUserBan(req, res) {
  const user = await query.user.find({ id: req.query.id });
  if (!user) {
    return res.render("partials/admin/dialog/message", {
      layout: false,
      message: "Could not find the user."
    });
  }
  res.render("partials/admin/dialog/ban_user", {
    layout: false,
    email: user.email,
    id: user.id
  });
}

async function manageUserPro(req, res) {
	const user = await query.user.find({ id: req.query.id });
	if (!user) {
		return res.render("partials/admin/dialog/message", {
			layout: false,
			message: "Could not find the user."
		});
	}

	res.render(
		utils.hasProAccess(user)
			? "partials/admin/dialog/suspend_pro"
			: "partials/admin/dialog/grant_pro",
		{
			layout: false,
			email: user.email,
			id: user.id
		}
	);
}

async function createUser(req, res) {
  res.render("partials/admin/dialog/create_user", {
    layout: false,
  });
}

async function addDomainAdmin(req, res) {
  res.render("partials/admin/dialog/add_domain", {
    layout: false,
  });
}

async function addDomainForm(req, res) {
  if (!utils.hasProFeature(req.user, "custom_domains")) {
    res.status(403).render("partials/settings/domain/pro_required");
    return;
  }

  res.render("partials/settings/domain/add_form");
}

async function confirmDomainDelete(req, res) {
  const domain = await query.domain.find({
    uuid: req.query.id,
    user_id: req.user.id
  });
  if (!domain) {
    throw new utils.CustomError("Could not find the domain.", 400);
  }
  res.render("partials/settings/domain/delete", {
    ...utils.sanitize.domain(domain)
  });
}

async function confirmDomainBan(req, res) {
  const domain = await query.domain.find({
    id: req.query.id
  });
  if (!domain) {
    throw new utils.CustomError("Could not find the domain.", 400);
  }
  const hasUser = !!domain.user_id;
  const hasLink = await query.link.find({ domain_id: domain.id });
  res.render("partials/admin/dialog/ban_domain", {
    id: domain.id,
    address: domain.address,
    hasUser,
    hasLink,
  });
}

async function confirmDomainDeleteAdmin(req, res) {
  const domain = await query.domain.find({
    id: req.query.id
  });
  if (!domain) {
    throw new utils.CustomError("Could not find the domain.", 400);
  }
  const hasLink = await query.link.find({ domain_id: domain.id });
  res.render("partials/admin/dialog/delete_domain", {
    id: domain.id,
    address: domain.address,
    hasLink,
  });
}

async function getReportEmail(req, res) {
  if (!env.REPORT_EMAIL) {
    throw new utils.CustomError("No report email is available.", 400);
  }
  res.render("partials/report/email", {
    report_email_address: env.REPORT_EMAIL
  });
}

async function getSupportEmail(req, res) {
  if (!env.CONTACT_EMAIL) {
    throw new utils.CustomError("No support email is available.", 400);
  }
  await utils.sleep(500);
  res.render("partials/support_email", {
    email: env.CONTACT_EMAIL,
  });
}

async function linkEdit(req, res) {
  const link = await query.link.find({
    uuid: req.params.id,
    ...(!utils.isAdmin(req.user) && { user_id: req.user.id })
  });
  const categories = await query.link.getDirectoryCategories();
	const selectedSubcategories = link ? await query.link.getLinkDirectorySubcategories(link.id) : [];
	const selectedSubcategoryIds = new Set(selectedSubcategories.map(item => Number(item.subcategory_id)));
	const subcategories = (await query.link.getDirectorySubcategories())
		.filter(item => !item.adult || !!req.user.adult_content_enabled);
	const selectedTopicSummary = subcategories
		.filter(item => selectedSubcategoryIds.has(Number(item.id)) && Number(item.category_id) === Number(link?.directory_category_id))
		.map(item => item.name).sort((a, b) => a.localeCompare(b)).join(", ");
  res.render("partials/links/edit", {
    ...(link && utils.sanitize.link_html(link)),
		pro_features_paused: !utils.hasProAccess(req.user),
    domain: link?.domain || link?.domain_name || env.DEFAULT_DOMAIN,
    can_use_custom_addresses: utils.hasProFeature(req.user, "custom_addresses"),
    can_use_password_protection: utils.hasProFeature(req.user, "password_protection"),
    can_set_expiration: utils.hasProAccess(req.user),
    can_use_gateway: utils.hasProAccess(req.user),
		can_use_player: utils.hasProAccess(req.user),
    can_use_fintag: utils.hasProAccess(req.user),
    can_manage_fresh: utils.hasProAccess(req.user),
    can_use_directory: utils.hasProAccess(req.user),
    can_use_paid_links: utils.hasProAccess(req.user),
		directory_subcategories: subcategories.map(item => ({
			...item,
			selected: selectedSubcategoryIds.has(Number(item.id)),
			category_selected: Number(item.category_id) === Number(link?.directory_category_id)
		})),
		has_directory_subcategories: subcategories.some(item => Number(item.category_id) === Number(link?.directory_category_id)),
		selected_topic_summary: selectedTopicSummary,
    directory_categories_main: categories.filter(category => category.name !== "Other").map(category => ({
      ...category,
      selected: Number(category.id) === Number(link?.directory_category_id)
    })),
    directory_category_other: categories.filter(category => category.name === "Other").map(category => ({
      ...category, selected: Number(category.id) === Number(link?.directory_category_id)
    }))[0],
  });
}

async function linkEditAdmin(req, res) {
  const link = await query.link.find({
    uuid: req.params.id,
  });
  const categories = await query.link.getDirectoryCategories();
	const selectedSubcategories = link ? await query.link.getLinkDirectorySubcategories(link.id) : [];
	const selectedSubcategoryIds = new Set(selectedSubcategories.map(item => Number(item.subcategory_id)));
	const subcategories = await query.link.getDirectorySubcategories();
	const selectedTopicSummary = subcategories
		.filter(item => selectedSubcategoryIds.has(Number(item.id)) && Number(item.category_id) === Number(link?.directory_category_id))
		.map(item => item.name).sort((a, b) => a.localeCompare(b)).join(", ");
  res.render("partials/admin/links/edit", {
    ...(link && utils.sanitize.link_html(link)),
		pro_features_paused: !utils.hasProAccess(req.user),
    domain: link?.domain || link?.domain_name || env.DEFAULT_DOMAIN,
    can_use_custom_addresses: true,
    can_use_password_protection: true,
    can_set_expiration: true,
    can_use_gateway: true,
		can_use_player: true,
    can_use_fintag: true,
    can_manage_fresh: true,
    can_use_directory: true,
    can_use_paid_links: true,
		directory_subcategories: subcategories.map(item => ({
			...item,
			selected: selectedSubcategoryIds.has(Number(item.id)),
			category_selected: Number(item.category_id) === Number(link?.directory_category_id)
		})),
		has_directory_subcategories: subcategories.some(item => Number(item.category_id) === Number(link?.directory_category_id)),
		selected_topic_summary: selectedTopicSummary,
    directory_categories_main: categories.filter(category => category.name !== "Other").map(category => ({
      ...category,
      selected: Number(category.id) === Number(link?.directory_category_id)
    })),
    directory_category_other: categories.filter(category => category.name === "Other").map(category => ({
      ...category, selected: Number(category.id) === Number(link?.directory_category_id)
    }))[0],
  });
}

module.exports = {
	faq,
  addDomainAdmin,
  addDomainForm,
  banned,
  confirmDomainBan,
  confirmDomainDelete,
  confirmDomainDeleteAdmin,
  confirmLinkBan,
  confirmLinkDelete,
  confirmUserBan,
  confirmUserDelete,
  createUser,
  getReportEmail,
  getSupportEmail,
  homepage,
  linkEdit,
  linkEditAdmin,
  links,
  login,
  logout,
	manageUserPro,
  notFound,
  pro,
  privacy,
  report,
  refunds,
  settings,
  terms,
  stats,
}
