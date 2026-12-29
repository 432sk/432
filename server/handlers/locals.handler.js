const query = require("../queries");
const coreport = require("../coreport");
const utils = require("../utils");
const env = require("../env");

function isHTML(req, res, next) {
  const accepts = req.accepts(["json", "html"]);
  req.isHTML = accepts === "html";
  next();
}

function noLayout(req, res, next) {
  res.locals.layout = null;
  next();
}

function viewTemplate(template) {
  return function (req, res, next) {
    req.viewTemplate = template;
    next();
  }
}

function config(req, res, next) {
  const protocolDomains = utils.getProtocolDomains();
  res.locals.default_domain = env.DEFAULT_DOMAIN;
	res.locals.section = req.path.split("/")[1];
	res.locals.anonymous_link_days = env.ANONYMOUS_LINK_EXPIRATION_DAYS;
	res.locals.free_link_days = env.FREE_LINK_EXPIRATION_DAYS;
  res.locals.site_name = env.SITE_NAME;
  res.locals.contact_email = env.CONTACT_EMAIL;
  res.locals.server_ip_address = env.SERVER_IP_ADDRESS;
  res.locals.server_cname_address = env.SERVER_CNAME_ADDRESS;
  res.locals.mail_enabled = env.MAIL_ENABLED;
  res.locals.report_email = env.REPORT_EMAIL;
  res.locals.git_url = env.GIT_URL;
  res.locals.api_docs_url = env.GIT_URL ? `${env.GIT_URL.replace(/\/$/, "")}/blob/main/docs/api.md` : "";
  res.locals.custom_styles = utils.getCustomCSSFileNames();
  res.locals.pro_membership = false;
	res.locals.pro_grace_period_days = env.PRO_GRACE_PERIOD_DAYS;
	res.locals.pro_price = env.PRO_PRICE;
	res.locals.pro_plans = coreport.proPlans();
	res.locals.pro_currency = coreport.CURRENCY;
  res.locals.payment_portal_fee_percent = env.PAYMENT_PORTAL_FEE_PERCENT;
  res.locals.payment_collector_configured = !!env.PAYMENT_COLLECTOR_COREID;
  res.locals.paid_link_max_amount = env.PAID_LINK_MAX_AMOUNT;
  res.locals.paid_link_max_amount_formatted = utils.formatCurrency(env.PAID_LINK_MAX_AMOUNT, "USDX");
  res.locals.protocol_domains_available = protocolDomains.length > 0;
  res.locals.protocol_domains_label = new Intl.ListFormat("en").format(
    protocolDomains.map(item => item.domain)
  );
  res.locals.cloudflare_oauth_enabled = !!(
    env.CLOUDFLARE_CLIENT_ID &&
    env.CLOUDFLARE_CLIENT_SECRET &&
    env.CLOUDFLARE_REDIRECT_URI &&
    env.APP_ORIGIN
  );
  next();
}

async function user(req, res, next) {
  const user = req.user;
  res.locals.user = user;
  if (user) {
    const isPro = utils.hasProAccess(user);
    const userDomains = await query.domain.get({ user_id: user.id });
    const userDomainObjs = userDomains.map(d => ({
      ...d,
      domain: d.address,
      id: d.uuid,
      custom: true
    }));
    const availableSystemDomains = [
	  ...utils.getGenericAdditionalDomains(),
	  ...(isPro ? utils.getProtocolDomains().map(item => item.domain) : [])
	];
    const systemDomainObjs = [...new Set(availableSystemDomains)]
      .map(address => {
		const protocol = utils.getAdditionalDomainProtocol(address);
		return {
			domain: address,
			...(protocol && { protocol })
		};
	  });
    res.locals.domains = [...userDomainObjs, ...systemDomainObjs].sort((a, b) => a.domain.localeCompare(b.domain));

    // Set pro status based on user's pro membership
    res.locals.pro_membership = isPro;
		res.locals.pro_in_grace = utils.isInProGracePeriod(user);
    res.locals.pro_expires_at = user.pro_expires_at;
    res.locals.pro_expires_at_label = user.pro_expires_at
      ? new Date(user.pro_expires_at).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })
      : null;
    res.locals.api_key_limit = utils.getApiKeyLimit(user);
    res.locals.can_use_custom_domains = utils.hasProFeature(user, "custom_domains");
    res.locals.can_use_favorites = utils.hasProFeature(user, "favorites");
    res.locals.can_use_custom_addresses = utils.hasProFeature(user, "custom_addresses");
    res.locals.can_use_password_protection = utils.hasProFeature(user, "password_protection");
    res.locals.can_use_stats = utils.hasProFeature(user, "stats");
    res.locals.can_set_expiration = utils.hasProAccess(user);
    res.locals.can_use_gateway = utils.hasProAccess(user);
		res.locals.can_use_player = utils.hasProAccess(user);
    res.locals.can_use_fintag = utils.hasProAccess(user);
    res.locals.can_manage_fresh = utils.hasProAccess(user);
    res.locals.can_use_directory = utils.hasProAccess(user);
    res.locals.can_use_paid_links = utils.hasProAccess(user);
    res.locals.can_use_earnings = utils.hasProAccess(user);
    res.locals.directory_categories = await query.link.getDirectoryCategories();
		res.locals.directory_subcategories = (await query.link.getDirectorySubcategories())
			.filter(item => !item.adult || !!user.adult_content_enabled);
    res.locals.directory_categories_main = res.locals.directory_categories.filter(category => category.name !== "Other");
    res.locals.directory_category_other = res.locals.directory_categories.find(category => category.name === "Other");
  } else {
    res.locals.domains = utils.getGenericAdditionalDomains().map(domain => ({ domain }));
    res.locals.pro_membership = false;
    res.locals.pro_expires_at = null;
    res.locals.pro_expires_at_label = null;
    res.locals.api_key_limit = 1;
    res.locals.can_use_custom_domains = false;
    res.locals.can_use_favorites = false;
    res.locals.can_use_custom_addresses = false;
    res.locals.can_use_password_protection = false;
    res.locals.can_use_stats = false;
    res.locals.can_set_expiration = false;
    res.locals.can_use_gateway = false;
		res.locals.can_use_player = false;
    res.locals.can_use_fintag = false;
    res.locals.can_manage_fresh = false;
    res.locals.can_use_directory = false;
    res.locals.can_use_paid_links = false;
    res.locals.can_use_earnings = false;
    res.locals.directory_categories = [];
		res.locals.directory_subcategories = [];
  }
  next();
}

async function createLink(req, res, next) {
  res.locals.user = req.user;
  res.locals.show_advanced = !!req.body.show_advanced;
  res.locals.paid_link_checked = req.body.paid === true || req.body.paid === "true" || req.body.paid === "on";
  res.locals.payment_core_id = req.body.payment_core_id;
  res.locals.payment_amount = req.body.payment_amount;
  res.locals.can_use_custom_addresses = utils.hasProFeature(req.user, "custom_addresses");
  res.locals.can_use_favorites = utils.hasProFeature(req.user, "favorites");
  res.locals.can_use_password_protection = utils.hasProFeature(req.user, "password_protection");
  res.locals.can_use_stats = utils.hasProFeature(req.user, "stats");
  res.locals.can_set_expiration = utils.hasProAccess(req.user);
  res.locals.can_use_gateway = utils.hasProAccess(req.user);
	res.locals.can_use_player = utils.hasProAccess(req.user);
  res.locals.can_use_fintag = utils.hasProAccess(req.user);
  res.locals.can_manage_fresh = utils.hasProAccess(req.user);
  res.locals.can_use_directory = utils.hasProAccess(req.user);
  res.locals.can_use_paid_links = utils.hasProAccess(req.user);
  res.locals.directory_categories = req.user ? await query.link.getDirectoryCategories() : [];
	res.locals.directory_subcategories = utils.hasProAccess(req.user)
		? (await query.link.getDirectorySubcategories()).filter(item => !item.adult || !!req.user.adult_content_enabled)
		: [];
  res.locals.directory_categories_main = res.locals.directory_categories.filter(category => category.name !== "Other");
  res.locals.directory_category_other = res.locals.directory_categories.find(category => category.name === "Other");
  next();
}

async function editLink(req, res, next) {
	res.locals.pro_features_paused = !utils.hasProAccess(req.user);
  res.locals.id = req.params.id;
  res.locals.class = "no-animation";
  res.locals.can_use_custom_addresses = utils.hasProFeature(req.user, "custom_addresses");
  res.locals.can_use_password_protection = utils.hasProFeature(req.user, "password_protection");
  res.locals.can_use_stats = utils.hasProFeature(req.user, "stats");
  res.locals.can_set_expiration = utils.hasProAccess(req.user);
  res.locals.can_use_gateway = utils.hasProAccess(req.user);
	res.locals.can_use_player = utils.hasProAccess(req.user);
  res.locals.can_use_fintag = utils.hasProAccess(req.user);
  res.locals.can_manage_fresh = utils.hasProAccess(req.user);
  res.locals.can_use_directory = utils.hasProAccess(req.user);
  res.locals.can_use_paid_links = utils.hasProAccess(req.user);
  res.locals.paid_link_checked = req.body.paid === true || req.body.paid === "true" || req.body.paid === "on";
  res.locals.directory_categories = await query.link.getDirectoryCategories();
	res.locals.directory_subcategories = (await query.link.getDirectorySubcategories())
		.filter(item => !item.adult || !!req.user.adult_content_enabled);
  res.locals.directory_categories_main = res.locals.directory_categories.filter(category => category.name !== "Other");
  res.locals.directory_category_other = res.locals.directory_categories.find(category => category.name === "Other");
  next();
}

function protected(req, res, next) {
  res.locals.id = req.params.id;
  res.locals.forward_query = Object.entries(req.body)
    .filter(([name, value]) =>
      !["password", "intent"].includes(name) &&
      value !== undefined &&
      value !== null
    )
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).map(item => ({
        name,
        value: String(item)
      }))
    );
  if (req.body.intent === "qr") {
    res.locals.protected_qr = true;
    res.locals.unlock_label = "Unlock & Show";
  }
  next();
}

module.exports = {
  config,
  createLink,
  editLink,
  isHTML,
  noLayout,
  protected,
  user,
  viewTemplate,
}
