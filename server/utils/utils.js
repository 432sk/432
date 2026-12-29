const { differenceInDays, differenceInHours, differenceInMonths, differenceInMilliseconds, subHours, subDays, subMonths, format } = require("date-fns");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const hbs = require("hbs");
const ms = require("ms");

const { ROLES } = require("../consts");
const knexUtils = require("./knex");
const knex = require("../knex");
const env = require("../env");

// Custom alphabet ID generator using crypto.randomBytes
function generateCustomId() {
  const bytes = randomBytes(env.LINK_LENGTH * 2); // Generate extra bytes for better distribution
  let result = '';
  for (let i = 0; i < env.LINK_LENGTH; i++) {
    const randomIndex = bytes[i] % env.LINK_CUSTOM_ALPHABET.length;
    result += env.LINK_CUSTOM_ALPHABET[randomIndex];
  }
  return result;
}

class CustomError extends Error {
  constructor(message, statusCode, data) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode ?? 500;
    this.data = data;
  }
}

const urlRegex = /^(?:(?:(?:https?|ftp):)?\/\/)(?:\S+(?::\S*)?@)?(?:(?!(?:10|127)(?:\.\d{1,3}){3})(?!(?:169\.254|192\.168)(?:\.\d{1,3}){2})(?!172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(?:[1-9]\d?|1\d\d|2[01]\d|22[0-3])(?:\.(?:1?\d{1,2}|2[0-4]\d|25[0-5])){2}(?:\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4]))|(?:(?:[a-z0-9\u00a1-\uffff][a-z0-9\u00a1-\uffff_-]{0,62})?[a-z0-9\u00a1-\uffff]\.)+(?:[a-z\u00a1-\uffff]{2,}\.?))(?::\d{2,5})?(?:[/?#]\S*)?$/i;

const charsNeedEscapeInRegExp = ".$*+?()[]{}|^-";
const customAlphabetEscaped = env.LINK_CUSTOM_ALPHABET
  .split("").map(c => charsNeedEscapeInRegExp.includes(c) ? "\\" + c : c).join("");
const customAlphabetRegex = new RegExp(`^[${customAlphabetEscaped}_-]+$`);
const customAddressRegex = new RegExp("^[a-zA-Z0-9-_]+$");
const customDomainLimit = 30;

function getAdminCoreIds() {
	return env.ADMIN_COREIDS.split(",")
		.map(id => id.trim().toUpperCase())
		.filter(id => /^(CB|AB|CE)\d{2}([A-F0-9]{40}|[A-F0-9]{114})$/.test(id));
}

function isAdmin(user) {
	if (!user) return false;
	// CorePass accounts may still have a role saved by the previous configuration.
	const coreId = user.coreId ?? user.core_id;
	if (coreId != null) return getAdminCoreIds().includes(coreId.trim().toUpperCase());
	return user.admin === true || String(user.role).toUpperCase() === ROLES.ADMIN;
}

function deleteCurrentToken(res) {
  res.clearCookie("token", { httpOnly: true, secure: env.isProd });
}

async function generateId(query, domain_id, domain_name) {
  const address = generateCustomId();
  const link = await query.link.find({
    address,
    domain_id: domain_id || null,
    domain_name: domain_name || null
  });
  if (link) {
    return generateId(query, domain_id, domain_name)
  };
  return address;
}

function addProtocol(url) {
  const hasProtocol = /^(\w+:|\/\/)/.test(url);
  return hasProtocol ? url : "http://" + url;
}

function getShortURL(address, domain) {
  const protocol = (env.CUSTOM_DOMAIN_USE_HTTPS || !domain) && !env.isDev ? "https://" : "http://";
  const link = `${domain || env.DEFAULT_DOMAIN}/${address}`;
  const url = `${protocol}${link}`;
  return { address, link, url };
}

function statsObjectToArray(obj) {
  const objToArr = (key) =>
    Array.from(Object.keys(obj[key]))
      .map((name) => ({
        name,
        value: obj[key][name]
      }))
      .sort((a, b) => b.value - a.value);

  return {
    browser: objToArr("browser"),
    os: objToArr("os"),
    country: objToArr("country"),
    referrer: objToArr("referrer"),
    utmCampaign: objToArr("utmCampaign"),
    utmSource: objToArr("utmSource"),
    utmMedium: objToArr("utmMedium"),
    utmContent: objToArr("utmContent"),
    utmTerm: objToArr("utmTerm")
  };
}

function getDifferenceFunction(type) {
  if (type === "lastDay") return differenceInHours;
  if (type === "lastWeek") return differenceInDays;
  if (type === "lastMonth") return differenceInDays;
  if (type === "lastYear") return differenceInMonths;
  throw new Error("Unknown type.");
}

function parseDatetime(date) {
  // because postgres and mysql return date, sqlite returns formatted iso 8601 string in utc
  return date instanceof Date ? date : new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(date) ? date : date + "Z");
}

function parseTimestamps(item) {
  return {
    created_at: parseDatetime(item.created_at),
    updated_at: parseDatetime(item.updated_at),
  }
}

function dateToUTC(date) {
  const dateUTC = date instanceof Date ? date.toISOString() : new Date(date).toISOString();

  // format the utc date in 'YYYY-MM-DD hh:mm:ss' for SQLite
  if (knex.isSQLite) {
    return dateUTC.substring(0, 10) + " " + dateUTC.substring(11, 19);
  }

  // mysql doesn't save time in utc, so format the date in local timezone instead
  if (knex.isMySQL) {
    return format(new Date(date), "yyyy-MM-dd HH:mm:ss");
  }

  // return unformatted utc string for postgres
  return dateUTC;
}

function getStatsPeriods(now) {
  return [
    ["lastDay", subHours(now, 24)],
    ["lastWeek", subDays(now, 7)],
    ["lastMonth", subDays(now, 30)],
    ["lastYear", subMonths(now, 12)],
  ]
}

function categorySlug(name) {
	return String(name || "")
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/&/g, " and ")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

const preservedURLs = [
	"robots.txt",
	"sitemap.xml",
	"favicon.ico",
	"manifest.webmanifest",
	"faq",
  "login",
  "logout",
  "404",
  "settings",
  "admin",
  "stats",
  "banned",
  "report",
  "verify-email",
  "verifyemail",
  "verify",
  "terms",
  "fresh",
  "directory",
  "confirm-link-delete",
  "confirm-link-ban",
  "confirm-user-delete",
  "confirm-user-ban",
  "create-user",
  "confirm-domain-delete-admin",
  "confirm-domain-ban",
  "add-domain-form",
  "confirm-domain-delete",
  "get-report-email",
  "get-support-email",
  "link",
  "admin",
  "url-password",
  "url-info",
  "api",
  "static",
  "images",
  "privacy",
  "protected",
  "css",
  "fonts",
  "libs",
  "pricing"
];

function parseBooleanQuery(query) {
  if (query === "true" || query === true) return true;
  if (query === "false" || query === false) return false;
  return undefined;
}

function getInitStats() {
  return Object.create({
    browser: {
      chrome: 0,
      edge: 0,
      firefox: 0,
      ie: 0,
      opera: 0,
      other: 0,
      safari: 0
    },
    os: {
      android: 0,
      ios: 0,
      linux: 0,
      macos: 0,
      other: 0,
      windows: 0
    },
    country: {},
    referrer: {},
    utmCampaign: {},
    utmSource: {},
    utmMedium: {},
    utmContent: {},
    utmTerm: {}
  });
}

// format date to relative date
const MINUTE = 60,
      HOUR = MINUTE * 60,
      DAY = HOUR * 24,
      WEEK = DAY * 7,
      MONTH = DAY * 30,
      YEAR = DAY * 365;
function getTimeAgo(dateString) {
  const date = new Date(dateString);
  const secondsAgo = Math.round((Date.now() - Number(date)) / 1000);

  if (secondsAgo < MINUTE) {
    return `${secondsAgo} second${secondsAgo !== 1 ? "s" : ""} ago`;
  }

  let divisor;
  let unit = "";

  if (secondsAgo < HOUR) {
    [divisor, unit] = [MINUTE, "minute"];
  } else if (secondsAgo < DAY) {
    [divisor, unit] = [HOUR, "hour"];
  } else if (secondsAgo < WEEK) {
    [divisor, unit] = [DAY, "day"];
  } else if (secondsAgo < MONTH) {
    [divisor, unit] = [WEEK, "week"];
  } else if (secondsAgo < YEAR) {
    [divisor, unit] = [MONTH, "month"];
  } else {
    [divisor, unit] = [YEAR, "year"];
  }

  const count = Math.floor(secondsAgo / divisor);
  return `${count} ${unit}${count > 1 ? "s" : ""} ago`;
}


const sanitize = {
  domain: domain => ({
    ...domain,
    ...parseTimestamps(domain),
    id: domain.uuid,
    banned: !!domain.banned,
    homepage: domain.homepage || env.DEFAULT_DOMAIN,
    uuid: undefined,
    user_id: undefined,
    banned_by_id: undefined
  }),
  link: link => {
    const timestamps = parseTimestamps(link);

    // Priority logic: domain_id (user's own domain) takes precedence over domain_name (additional domains)
    // If domain_id exists, use the joined domain address, otherwise use domain_name
    const domain = link.domain || link.domain_name;

    return {
      ...link,
      ...timestamps,
      banned_by_id: undefined,
      domain_id: undefined,
      user_id: undefined,
      uuid: undefined,
      banned: !!link.banned,
      id: link.uuid,
      password: !!link.password,
      link: getShortURL(link.address, domain).url,
    }
  },
  link_html: link => {
    const timestamps = parseTimestamps(link);

    // Priority logic: domain_id (user's own domain) takes precedence over domain_name (additional domains)
    // If domain_id exists, use the joined domain address, otherwise use domain_name
    const domain = link.domain || link.domain_name;

    return {
      ...link,
      ...timestamps,
      banned_by_id: undefined,
      domain_id: undefined,
      user_id: undefined,
      uuid: undefined,
      banned: !!link.banned,
      id: link.uuid,
      relative_created_at: getTimeAgo(timestamps.created_at),
      relative_expire_in: link.expire_in && ms(differenceInMilliseconds(parseDatetime(link.expire_in), new Date()), { long: true }),
      password: !!link.password,
      visit_count: link.visit_count.toLocaleString("en-US"),
      link: getShortURL(link.address, domain),
    }
  },
  link_admin: link => {
    const timestamps = parseTimestamps(link);

    // Priority logic: domain_id (user's own domain) takes precedence over domain_name (additional domains)
    // If domain_id exists, use the joined domain address, otherwise use domain_name
    const domain = link.domain || link.domain_name;

    return {
      ...link,
      ...timestamps,
      domain: domain || env.DEFAULT_DOMAIN,
      id: link.uuid,
      relative_created_at: getTimeAgo(timestamps.created_at),
      relative_expire_in: link.expire_in && ms(differenceInMilliseconds(parseDatetime(link.expire_in), new Date()), { long: true }),
      password: !!link.password,
      visit_count: link.visit_count.toLocaleString("en-US"),
      link: getShortURL(link.address, domain)
    }
  },
  user_admin: user => {
    const timestamps = parseTimestamps(user);
		const admin = isAdmin(user);
    return {
      ...user,
      ...timestamps,
      links_count: (user.links_count ?? 0).toLocaleString("en-US"),
      relative_created_at: getTimeAgo(timestamps.created_at),
      relative_updated_at: getTimeAgo(timestamps.updated_at),
			role: admin ? ROLES.ADMIN : ROLES.USER,
			is_admin: admin,
      is_pro: hasProAccess(user),
      pro_expires_at_label: user.pro_expires_at
        ? new Date(user.pro_expires_at).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })
        : null,
    }
  },
  domain_admin: domain => {
    const timestamps = parseTimestamps(domain);
    return {
      ...domain,
      ...timestamps,
      links_count: (domain.links_count ?? 0).toLocaleString("en-US"),
      relative_created_at: getTimeAgo(timestamps.created_at),
      relative_updated_at: getTimeAgo(timestamps.updated_at),
    }
  }
};

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function removeWww(host) {
  return host.replace("www.", "");
};

function registerHandlebarsHelpers() {
  hbs.registerHelper("ifEquals", function(arg1, arg2, options) {
    return (arg1 === arg2) ? options.fn(this) : options.inverse(this);
  });

  hbs.registerHelper("json", function(context) {
    return JSON.stringify(context);
  });

  hbs.registerHelper("withoutProtocol", function(value) {
    return String(value || "").replace(/^[a-z][a-z\d+.-]*:(?:\/\/)?/i, "");
  });

  const blocks = {};

  hbs.registerHelper("extend", function(name, context) {
      let block = blocks[name];
      if (!block) {
          block = blocks[name] = [];
      }
      block.push(context.fn(this));
  });

  hbs.registerHelper("block", function(name) {
      const val = (blocks[name] || []).join("\n");
      blocks[name] = [];
      return val;
  });
  hbs.registerPartials(path.join(__dirname, "../views/partials"), function (err) {});
  const customPartialsPath = path.join(__dirname, "../../custom/views/partials");
  const customPartialsExist = fs.existsSync(customPartialsPath);
  if (customPartialsExist) {
    hbs.registerPartials(customPartialsPath, function (err) {});
  }
}

// grab custom styles file name from the custom/css folder
const custom_css_file_names = [];
const customCSSPath = path.join(__dirname, "../../custom/css");
const customCSSExists = fs.existsSync(customCSSPath);
if (customCSSExists) {
  fs.readdir(customCSSPath, function(error, files) {
    if (error) {
      console.warn("Could not read the custom CSS folder:", error);
    } else {
      files.forEach(function(file_name) {
        custom_css_file_names.push(file_name);
      });
    }
  })
}

function getCustomCSSFileNames() {
  return custom_css_file_names;
}

function parseDomainList(value) {
	return [...new Set(
		String(value || "")
			.split(",")
			.map(domain => domain.trim())
			.filter(Boolean)
	)];
}

function getProtocolDomains() {
	return [
		...parseDomainList(env.DOMAINS_PAYTO).map(domain => ({ domain, protocol: "payto" })),
		...parseDomainList(env.DOMAINS_IPFS).map(domain => ({ domain, protocol: "ipfs" })),
		...parseDomainList(env.DOMAINS_MAGNET).map(domain => ({ domain, protocol: "magnet" }))
	];
}

function getGenericAdditionalDomains() {
	return parseDomainList(env.ADDITIONAL_DOMAINS);
}

// Get all environment-configured domains used for routing and lookup.
function getAdditionalDomains() {
	return [...new Set([
		...getGenericAdditionalDomains(),
		...getProtocolDomains().map(item => item.domain)
	])];
}

function getAdditionalDomainProtocol(address) {
	if (getGenericAdditionalDomains().includes(address)) return null;
	return getProtocolDomains().find(item => item.domain === address)?.protocol || null;
}

// Get all available domains (default + additional)
function getAllAvailableDomains() {
  const domains = [env.DEFAULT_DOMAIN];

  domains.push(...getAdditionalDomains());

  return domains;
}

function isProUser(user) {
  if (!user) return false;
  if (isAdmin(user)) return true;

  if (user.pro_status === "free") return false;

  if (user.pro_expires_at && parseDatetime(user.pro_expires_at) <= new Date()) {
    return false;
  }

  return true;
}

// Check if user has pro access
function hasProAccess(user) {
  return isProUser(user);
}

function isInProGracePeriod(user, now = new Date()) {
	if (!user || isAdmin(user) || !["pro", "pro_plus"].includes(user.pro_status) || !user.pro_expires_at) return false;
	const expiration = parseDatetime(user.pro_expires_at).getTime();
	return expiration <= now.getTime() && now.getTime() < expiration + env.PRO_GRACE_PERIOD_DAYS * 86400000;
}

const API_KEY_LIMITS = Object.freeze({ free: 1, pro: 20 });

function getApiKeyLimit(user) {
	return isInProGracePeriod(user) ? 0 : isProUser(user) ? API_KEY_LIMITS.pro : API_KEY_LIMITS.free;
}

function getProFeatureAccess(user) {
  return {
    custom_addresses: hasProFeature(user, "custom_addresses"),
    custom_domains: hasProFeature(user, "custom_domains"),
    password_protection: hasProFeature(user, "password_protection"),
    stats: hasProFeature(user, "stats"),
    expiration: hasProAccess(user),
    favorites: hasProFeature(user, "favorites"),
    gateways: hasProAccess(user),
		media_player: hasProAccess(user),
    fintag: hasProAccess(user),
    fresh_links_control: hasProAccess(user),
    directory_listing: hasProAccess(user),
    paid_links: hasProAccess(user),
  };
}

const apiKeyDescriptionAdjectives = [
  "brisk",
  "calm",
  "clever",
  "direct",
  "steady",
  "tidy",
  "useful",
];
const apiKeyDescriptionNouns = [
  "bridge",
  "client",
  "gateway",
  "portal",
  "script",
  "service",
  "worker",
];

function generateApiKeyDescription() {
  const adjective = apiKeyDescriptionAdjectives[Math.floor(Math.random() * apiKeyDescriptionAdjectives.length)];
  const noun = apiKeyDescriptionNouns[Math.floor(Math.random() * apiKeyDescriptionNouns.length)];
  const suffix = Math.floor(100 + Math.random() * 900);
  return `${adjective}-${noun}-${suffix}`;
}

function formatCurrency(value, currency = "USD") {
	if (currency === "USDX") {
		return (Number(value) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " USDX";
	}
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(value) || 0);
}

// Check if user has specific pro feature
function hasProFeature(user, feature) {
  if (isAdmin(user)) return true;
  if (!hasProAccess(user)) return false;

  // If user has specific features defined, check them
  if (user.pro_features && user.pro_features[feature] !== undefined) {
    return user.pro_features[feature];
  }

  // Default pro features based on status
  const defaultFeatures = {
    pro: {
      custom_addresses: true,
      custom_domains: true,
      favorites: true,
      password_protection: true,
      stats: true,
      fintag: true,
      advanced_analytics: true,
      api_access: true,
      priority_support: false,
      unlimited_links: false,
    },
    pro_plus: {
      custom_addresses: true,
      custom_domains: true,
      favorites: true,
      password_protection: true,
      stats: true,
      fintag: true,
      advanced_analytics: true,
      api_access: true,
      priority_support: true,
      unlimited_links: true,
    }
  };

  return defaultFeatures[user.pro_status]?.[feature] ?? false;
}

module.exports = {
  addProtocol,
  customAddressRegex,
  customAlphabetRegex,
  customDomainLimit,
  CustomError,
  dateToUTC,
  deleteCurrentToken,
  generateId,
  getCustomCSSFileNames,
  getDifferenceFunction,
	getAdminCoreIds,
  getInitStats,
  getShortURL,
  getStatsPeriods,
  isAdmin,
  parseBooleanQuery,
  parseDatetime,
  parseTimestamps,
	categorySlug,
  preservedURLs,
  registerHandlebarsHelpers,
  removeWww,
  sanitize,
  sleep,
  statsObjectToArray,
  urlRegex,
  getAdditionalDomains,
  getAdditionalDomainProtocol,
	getGenericAdditionalDomains,
	getProtocolDomains,
  getAllAvailableDomains,
	API_KEY_LIMITS,
	getApiKeyLimit,
  getProFeatureAccess,
  generateApiKeyDescription,
  formatCurrency,
  hasProAccess,
  hasProFeature,
	isInProGracePeriod,
  isProUser,
  ...knexUtils,
}
