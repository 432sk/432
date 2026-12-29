const admin = require("./admin.handler");
const coreport = require("../coreport");
const paymentFormats = require("../utils/payment-formats");
const { addDays, differenceInSeconds } = require("date-fns");
const promisify = require("node:util").promisify;
const bcrypt = require("bcryptjs");
const { isbot } = require("isbot");
const URL = require("node:url");
const dns = require("node:dns");
const ICAN = require("@blockchainhub/ican");

const validators = require("./validators.handler");
const map = require("../utils/map.json");
const transporter = require("../mail");
const query = require("../queries");
const queue = require("../queues");
const utils = require("../utils");
const env = require("../env");
const helpers = require("./helpers.handler");
const { ABUSE_SUBJECTS } = require("../consts");

const CustomError = utils.CustomError;
const dnsLookup = promisify(dns.lookup);
const protectedPasswordRateLimit = helpers.rateLimit({ window: 60, limit: 10 });

function runProtectedPasswordRateLimit(req, res) {
  return new Promise((resolve, reject) => {
    protectedPasswordRateLimit(req, res, err => {
      if (err) {
        reject(err);
        return;
      }

      resolve();
    });
  });
}

function getDefaultLinkExpiry(user, now = new Date()) {
  const retentionDays = user
    ? env.FREE_LINK_EXPIRATION_DAYS
    : env.ANONYMOUS_LINK_EXPIRATION_DAYS;

  return utils.dateToUTC(addDays(now, retentionDays));
}

function getCreateExpireIn(user, expireIn) {
  const isPro = utils.hasProAccess(user);
  if (isPro) return expireIn || null;

  if (expireIn) {
    throw new CustomError("Custom expiration is available with Pro.", 403);
  }

  return getDefaultLinkExpiry(user);
}

function assertCanUseCustomAddress(user) {
  if (utils.hasProFeature(user, "custom_addresses")) return;

  throw new CustomError("Custom addresses are available with Pro.", 403);
}

function assertCanUsePasswordProtection(user) {
  if (utils.hasProFeature(user, "password_protection")) return;

  throw new CustomError("Password protection is available with Pro.", 403);
}

function assertCanFavorite(user) {
	if (utils.hasProFeature(user, "favorites")) return;

	throw new CustomError("Favorites are available with Pro.", 403);
}

function assertCanSetExpiration(user) {
  if (utils.hasProAccess(user)) return;

  throw new CustomError("Custom expiration is available with Pro.", 403);
}

function assertCanUseFintag(user) {
  if (utils.hasProAccess(user)) return;

  throw new CustomError("FinTag is available with Pro.", 403);
}

function hasFintagInput(body) {
  return !!(body.fintag_ican_xcb || body.fintag_defi_fee);
}

function normalizeOptionalFintagFee(value) {
  return value === "" || value === null || value === undefined ? null : value;
}

function hasFintagSettings(link) {
  return !!(link.fintag_ican_xcb || link.fintag_defi_fee !== null && link.fintag_defi_fee !== undefined);
}

function getFintagFeeContent(fee) {
  if (fee === null || fee === undefined || fee === "") return null;
  return `${Number(fee).toFixed(2)}%`;
}

function getTargetProtocol(target) {
  const value = String(target || "").toLowerCase();
  if (value.startsWith("payto://")) return "payto";
  if (value.startsWith("ipfs://")) return "ipfs";
  if (value.startsWith("magnet:")) return "magnet";
  return null;
}

const UTM_PARAMETERS = ["campaign", "source", "medium", "content", "term"];

function getUTMParameters(values) {
	return UTM_PARAMETERS.reduce((utm, parameter) => {
		const value = values?.[`utm_${parameter}`];
		if (typeof value !== "string" || !value.trim()) return utm;
		utm[parameter] = value.trim().toLowerCase().slice(0, 200);
		return utm;
	}, {});
}

function appendUTMParameters(target, utm) {
	if (!/^https?:\/\//i.test(target) || !Object.keys(utm).length) return target;
	const url = new URL.URL(target);
	Object.entries(utm).forEach(([parameter, value]) => {
		const name = `utm_${parameter}`;
		if (!url.searchParams.has(name)) url.searchParams.append(name, value);
	});
	return url.toString();
}

function getForwardedQueryParameters(source = {}, excluded = []) {
	const excludedNames = new Set(excluded);
	return Object.entries(source).flatMap(([name, rawValue]) => {
		if (excludedNames.has(name) || rawValue === undefined || rawValue === null) return [];
		const values = Array.isArray(rawValue) ? rawValue : [rawValue];
		return values
			.filter(value => ["string", "number", "boolean"].includes(typeof value))
			.map(value => ({ name, value: String(value) }));
	});
}

function appendQueryParameters(target, source = {}, excluded = []) {
	if (/^(?:payto|magnet):/i.test(target)) return target;
	const parameters = getForwardedQueryParameters(source, excluded);
	if (!parameters.length) return target;

	try {
		const url = new URL.URL(target);
		const destinationNames = new Set(url.searchParams.keys());
		parameters.forEach(({ name, value }) => {
			if (!destinationNames.has(name)) url.searchParams.append(name, value);
		});
		return url.toString();
	} catch {
		return target;
	}
}

function normalizeGatewayValue(value) {
  return value === true || value === "true" || value === "on";
}

function normalizeSubcategoryIds(value) {
	return Array.isArray(value) ? value.map(Number).filter(Number.isInteger) : [];
}

function assertCanIncludePlayer(target, includePlayer, user) {
	if (!includePlayer) return;
	if (!utils.hasProAccess(user)) {
		throw new CustomError("Media player is available with Pro.", 403);
	}
	if (getTargetProtocol(target) === "magnet") return;

	throw new CustomError("Player can only be included with magnet links.", 400);
}

function assertCanUseGatewayTarget(target, useGateway, user) {
  if (!useGateway) return target;
  if (!utils.hasProAccess(user)) {
    throw new CustomError("Gateways are available with Pro.", 403);
  }

  const protocol = getTargetProtocol(target);
  if (protocol === "payto" || protocol === "ipfs") return;

  throw new CustomError("Gateway can only be used with PayTo or IPFS links.", 400);
}

function getGatewayTarget(target, useGateway, paymentFormat) {
  if (!useGateway) return target;

  const protocol = getTargetProtocol(target);
  if (protocol === "payto") {
    return paymentFormats.gatewayTarget(target, paymentFormat);
  }

  if (protocol === "ipfs") {
    const ipfsPath = target.replace(/^ipfs:\/\//i, "").replace(/^\/+/, "");
    return `https://ipf.sk/ipfs/${ipfsPath}`;
  }

  return target;
}

function renderFintagRedirect(req, res, link, target) {
  if (!req.isHTML || !hasFintagSettings(link)) {
    return res.redirect(target);
  }

  return res.render("redirect", {
    layout: null,
    title: "Redirecting",
    target,
    fintag_ican_xcb: link.fintag_ican_xcb,
    fintag_defi_fee: getFintagFeeContent(link.fintag_defi_fee),
  });
}

function renderMagnetPlayer(req, res, link, target) {
	if (req.isHTML && link.include_player && getTargetProtocol(target) === "magnet") {
		return res.render("player", {
			title: "Magnet player",
			target
		});
	}

	return renderFintagRedirect(req, res, link, target);
}

function getQRDestination(link) {
	if (link.paid) return { type: "protected", label: "Paid link" };
  if (link.password) {
    return {
      type: "protected",
      label: "Protected link"
    };
  }

  const target = String(link.target || "");
  const lowerTarget = target.toLowerCase();

  if (lowerTarget.startsWith("payto://")) {
    return {
      type: "payto",
      label: target.replace(/^payto:\/\//i, "").split("/")[0]
    };
  }

  if (lowerTarget.startsWith("ipfs://")) {
    return {
      type: "ipfs",
      label: target.replace(/^ipfs:\/\//i, "").split("/")[0]
    };
  }

  if (lowerTarget.startsWith("magnet:")) {
    return {
      type: "magnet",
      label: "Magnet link"
    };
  }

  const parsed = URL.parse(target);
  const host = utils.removeWww(parsed.host || target.replace(/^\w+:\/\//, "").split("/")[0]);
  if (host.toLowerCase().endsWith(".onion")) {
    return {
      type: "tor",
      label: "Tor website"
    };
  }

  return {
    type: "web",
    label: host
  };
}

function getLinkDomainMatch(domain_id, domain_name) {
  return {
    domain_id: domain_id || null,
    domain_name: domain_name || null
  };
}

function getExistingLinkDomainMatch(link) {
  return getLinkDomainMatch(link.domain_id, link.domain_name);
}

async function applyOwnerProAccess(link) {
	if (!link?.user_id) return link;
	const owner = await query.user.find({ id: link.user_id });
	if (utils.hasProAccess(owner)) return link;
	if (link.password && !utils.isInProGracePeriod(owner)) return null;
	return { ...link, use_gateway: false, include_player: false, paid: false,
		fintag_ican_xcb: null, fintag_defi_fee: null };
}

async function getShortLinkFromRequest(req) {
  const host = utils.removeWww(req.headers.host);
  let domain = null;

  if (host !== env.DEFAULT_DOMAIN) {
    domain = await query.domain.find({ address: host });

    if (!domain) {
      const additionalDomains = utils.getAdditionalDomains();
      if (additionalDomains.includes(host)) {
        domain = {
          address: host,
          homepage: `https://${host}`,
          id: `env-${host}`
        };
      }
    }
  }

  const address = req.params.id.replace("+", "");
  const match = domain?.id && String(domain.id).startsWith("env-")
    ? {
      address,
      ...getLinkDomainMatch(null, domain.address)
    }
    : {
      address,
      ...getLinkDomainMatch(domain ? domain.id : null, null)
    };

  return {
    domain,
    link: await applyOwnerProAccess(await query.link.find(match))
  };
}

async function getShortLinkByAddress(req) {
  const address = String(req.params.address || req.params.id || "").replace("+", "");
  const domainAddress = utils.removeWww(String(req.query.domain || req.body?.domain || env.DEFAULT_DOMAIN));
  let domain = null;

  if (domainAddress && domainAddress !== env.DEFAULT_DOMAIN) {
    domain = await query.domain.find({ address: domainAddress });

    if (!domain && utils.getAdditionalDomains().includes(domainAddress)) {
      domain = {
        address: domainAddress,
        homepage: `https://${domainAddress}`,
        id: `env-${domainAddress}`
      };
    }
  }

  const match = domain?.id && String(domain.id).startsWith("env-")
    ? {
      address,
      ...getLinkDomainMatch(null, domain.address)
    }
    : {
      address,
      ...getLinkDomainMatch(domain ? domain.id : null, null)
    };

  return {
    domain,
    link: await applyOwnerProAccess(await query.link.find(match))
  };
}

function getLookupResponse(link, target) {
  return {
    address: link.address,
    domain: link.domain || link.domain_name || env.DEFAULT_DOMAIN,
    id: link.uuid,
    link: utils.getShortURL(link.address, link.domain || link.domain_name).link,
    password: !!link.password,
    target,
  };
}

async function get(req, res) {
  const { limit, skip } = req.context;
  const search = req.query.search;
  const userId = req.user.id;
  const favoritesOnly = utils.parseBooleanQuery(req.query.favorites) === true;
  const canUseFavorites = utils.hasProFeature(req.user, "favorites");
  const canUseEarnings = utils.hasProAccess(req.user);
  const protocol = String(req.query.protocol || "").toLowerCase();
  const sort = String(req.query.sort || "").toLowerCase();
  const direction = String(req.query.direction || "").toLowerCase();
  const supportedProtocols = ["", "web", "payto", "ipfs", "magnet"];
  const supportedSorts = ["", "target", "created_at", "short_link", "views", "favorite", "earnings"];
  const supportedDirections = ["", "asc", "desc"];

  if (!supportedProtocols.includes(protocol)) {
    throw new CustomError("Protocol filter is invalid.", 400);
  }
  if (!supportedSorts.includes(sort) || !supportedDirections.includes(direction)) {
    throw new CustomError("Link sort is invalid.", 400);
  }
  if (!!sort !== !!direction) {
    throw new CustomError("Link sort and direction must be used together.", 400);
  }

  if (favoritesOnly || sort === "favorite") {
    assertCanFavorite(req.user);
  }
  if (sort === "earnings" && !canUseEarnings) {
    throw new CustomError("Earnings are available with Pro.", 403);
  }

  const match = {
    user_id: userId,
    ...(favoritesOnly && { favorite: true })
  };

  const [data, total] = await Promise.all([
    query.link.get(match, {
      direction,
      includeEarnings: canUseEarnings,
      limit,
      protocol,
      search,
      skip,
      sort
    }),
    query.link.total(match, { protocol, search })
  ]);

  if (req.isHTML) {
    const canUseStats = utils.hasProFeature(req.user, "stats");
    res.render("partials/links/table", {
      total,
      limit,
      skip,
      links: data.map(link => ({
        ...utils.sanitize.link_html(link),
        can_use_stats: canUseStats,
        can_use_favorites: canUseFavorites,
        can_use_earnings: canUseEarnings,
        earnings_formatted: utils.formatCurrency(link.earnings, "USDX"),
        successful_payments: Number(link.successful_payments || 0),
      })),
      can_use_favorites: canUseFavorites,
      can_use_earnings: canUseEarnings,
      favorites_only: favoritesOnly,
      protocol_filter: protocol,
      sort,
      sort_direction: direction,
    })
    return;
  }

  return res.send({
    total,
    limit,
    skip,
    protocol,
    sort,
    direction,
    data: data.map(utils.sanitize.link),
  });
};

async function favorite(req, res) {
	assertCanFavorite(req.user);

	const link = await query.link.find({
		uuid: req.params.id,
		user_id: req.user.id,
	});

	if (!link) {
		throw new CustomError("Link was not found.", 404);
	}

	const [updatedLink] = await query.link.update(
		{ id: link.id },
		{ favorite: req.body.favorite }
	);

	if (req.isHTML) {
		res.setHeader("HX-Trigger", "reloadMainTable");
		return res.status(204).send();
	}

	return res.status(200).send(utils.sanitize.link(updatedLink));
}

async function lookup(req, res) {
  const { link } = await getShortLinkByAddress(req);

  if (!link || link.banned) {
    throw new CustomError("Link could not be found.", 404);
  }

	if (link.paid) return res.status(402).json({ error: "Payment is required." });
  if (link.password) {
    throw new CustomError("Password is required.", 401);
  }

  return res.status(200).send(getLookupResponse(link, getGatewayTarget(link.target, link.use_gateway, link.payment_format)));
}

async function lookupProtected(req, res) {
  const { link } = await getShortLinkByAddress(req);

  if (!link || link.banned || link.paid || !link.password) {
    throw new CustomError("Link could not be found.", 404);
  }

  const matches = await bcrypt.compare(req.body.password, link.password);
  if (!matches) {
    throw new CustomError("Password is not correct.", 401);
  }

  return res.status(200).send(getLookupResponse(link, getGatewayTarget(link.target, link.use_gateway, link.payment_format)));
}

async function getAdmin(req, res) {
  const { limit, skip } = req.context;
  const search = req.query.search;
  const user = req.query.user;
  let domain = req.query.domain;
  const banned = utils.parseBooleanQuery(req.query.banned);
  const anonymous = utils.parseBooleanQuery(req.query.anonymous);
  const has_domain = utils.parseBooleanQuery(req.query.has_domain);
  const protocol = String(req.query.protocol || "").toLowerCase();
  const sort = String(req.query.sort || "").toLowerCase();
  const direction = String(req.query.direction || "").toLowerCase();
  const supportedProtocols = ["", "web", "payto", "ipfs", "magnet"];
  const supportedSorts = ["", "target", "created_at", "short_link", "views", "earnings"];
  const supportedDirections = ["", "asc", "desc"];

  if (!supportedProtocols.includes(protocol)) {
    throw new CustomError("Protocol filter is invalid.", 400);
  }
  if (!supportedSorts.includes(sort) || !supportedDirections.includes(direction)) {
    throw new CustomError("Link sort is invalid.", 400);
  }
  if (!!sort !== !!direction) {
    throw new CustomError("Link sort and direction must be used together.", 400);
  }

  const match = {
    ...(banned !== undefined && { banned }),
    ...(anonymous !== undefined && { user_id: [anonymous ? "is" : "is not", null] }),
    ...(has_domain !== undefined && { domain_id: [has_domain ? "is not" : "is", null] }),
  };

	// The default host is stored without a custom or additional domain.
  if (domain === env.DEFAULT_DOMAIN) {
    domain = undefined;
    match.domain_id = null;
		match.domain_name = null;
  }

  const [data, total] = await Promise.all([
    query.link.getAdmin(match, { direction, domain, limit, protocol, search, skip, sort, user }),
    query.link.totalAdmin(match, { domain, protocol, search, user })
  ]);

  const links = data.map(link => ({
    ...utils.sanitize.link_admin(link),
    earnings_formatted: utils.formatCurrency(link.earnings, "USDX"),
    successful_payments: Number(link.successful_payments || 0)
  }));

  if (req.isHTML) {
		return admin.results(req, res, "links", links, total);
  }

  return res.send({
    total,
    limit,
    skip,
    protocol,
    sort,
    direction,
    data: links,
  });
};

async function create(req, res) {
  const { reuse, password, customurl, description, fetched_domain, expire_in, fintag_ican_xcb, fintag_defi_fee } = req.body;
  const normalizedFintagDefiFee = normalizeOptionalFintagFee(fintag_defi_fee);
  const target = req.body.target;
  const use_gateway = normalizeGatewayValue(req.body.use_gateway);
	const include_player = normalizeGatewayValue(req.body.include_player);
  const isPro = utils.hasProAccess(req.user);
  const fresh = !req.user ? false : isPro ? normalizeGatewayValue(req.body.fresh) : true;
  const paid = isPro && normalizeGatewayValue(req.body.paid);
  const directory_category_id = isPro ? req.body.directory_category_id || null : null;
	const directory_subcategory_ids = isPro ? normalizeSubcategoryIds(req.body.directory_subcategory_ids) : [];
  if (paid && (!req.body.payment_core_id || !req.body.payment_amount)) {
    throw new CustomError("Paid links require a valid Core ID and USDX amount.", 400);
  }
  if ((paid || directory_category_id) && password) {
    throw new CustomError("Password-protected links cannot be paid or listed in the directory.", 400);
  }
  assertCanUseGatewayTarget(target, use_gateway, req.user);
	const payment_format = await paymentFormats.resolve(target, use_gateway, req.body.payment_format, utils.hasProAccess(req.user));
	assertCanIncludePlayer(target, include_player, req.user);
  if (hasFintagInput(req.body)) {
    assertCanUseFintag(req.user);
  }

  // Handle virtual domains (additional domains from environment)
  const isVirtualDomain = fetched_domain && typeof fetched_domain.id === 'string' && fetched_domain.id.startsWith('env-');

  // Priority logic: domain_id (user's own domain) takes precedence over domain_name (additional domains)
  let domain_id = null;
  let domain_name = null;

  if (fetched_domain) {
    if (typeof fetched_domain.id === 'number') {
      // User's own domain from database - use domain_id
      domain_id = fetched_domain.id;
      domain_name = null;
    } else if (isVirtualDomain) {
      // Additional domain from environment - use domain_name
      domain_id = null;
      domain_name = fetched_domain.address;
    }
  }

  const targetDomain = utils.removeWww(URL.parse(target).hostname);

  const tasks = await Promise.all([
    reuse &&
      query.link.find({
        target,
        use_gateway,
		payment_format,
		include_player,
        fintag_ican_xcb: fintag_ican_xcb || null,
        fintag_defi_fee: normalizedFintagDefiFee,
        user_id: req.user.id,
        ...getLinkDomainMatch(domain_id, domain_name)
      }),
    customurl &&
      query.link.find({
        address: customurl,
        ...getLinkDomainMatch(domain_id, domain_name)
      }),
    !customurl && utils.generateId(query, domain_id, domain_name),
    validators.bannedDomain(targetDomain),
    validators.bannedHost(targetDomain)
  ]);

  // if "reuse" is true, try to return
  // the existent URL without creating one
  if (tasks[0]) {
    return res.json(utils.sanitize.link(tasks[0]));
  }

  // Check if custom link already exists
  if (tasks[1]) {
    const error = "Custom URL is already in use.";
    res.locals.errors = { customurl: error };
    throw new CustomError(error);
  }

  // Create new link
  const address = customurl || tasks[2];
  if (customurl) {
    assertCanUseCustomAddress(req.user);
  }
  if (password) {
    assertCanUsePasswordProtection(req.user);
  }

  const link = await query.link.create({
    password,
    address,
    domain_id,
    domain_name,
    description: req.user ? description : undefined,
    target,
    use_gateway,
	payment_format,
	include_player,
    fintag_ican_xcb,
    fintag_defi_fee: normalizedFintagDefiFee,
    fresh: password ? false : fresh,
    directory_category_id,
    paid,
    payment_core_id: paid ? req.body.payment_core_id : null,
    payment_amount: paid ? req.body.payment_amount : null,
    expire_in: getCreateExpireIn(req.user, expire_in),
    user_id: req.user && req.user.id
  });
	await query.link.setLinkDirectorySubcategories(link.id, directory_subcategory_ids);

  // Set the domain address for the response
  link.domain = fetched_domain?.address;

  if (req.isHTML) {
    res.setHeader("HX-Trigger", "reloadMainTable");
    const shortURL = utils.getShortURL(link.address, link.domain);
    return res.render("partials/shortener", {
      link: shortURL.link,
      url: shortURL.url,
    });
  }

  return res
    .status(201)
    .send(utils.sanitize.link({ ...link }));
}

async function edit(req, res) {
  const link = await query.link.find({
    uuid: req.params.id,
    ...(!utils.isAdmin(req.user) && { user_id: req.user.id })
  });

  if (!link) {
    throw new CustomError("Link was not found.");
  }

  const submittedPassword = typeof req.body.password === "string" &&
    req.body.password.replace(/•/g, "").length > 0;
  let isChanged = false;
  [
    [req.body.address, "address"],
    [req.body.target, "target"],
    [req.body.description, "description"],
    [req.body.expire_in, "expire_in"],
    [req.body.password, "password"],
    [req.body.use_gateway, "use_gateway"],
	[req.body.payment_format, "payment_format"],
	[req.body.include_player, "include_player"],
    [req.body.fintag_ican_xcb, "fintag_ican_xcb"],
    [req.body.fintag_defi_fee, "fintag_defi_fee"],
    [req.body.directory_category_id, "directory_category_id"],
	[req.body.directory_subcategory_ids, "directory_subcategory_ids"],
    [req.body.paid, "paid"],
    [req.body.payment_core_id, "payment_core_id"],
    [req.body.payment_amount, "payment_amount"]
  ].forEach(([value, name]) => {
    if (!value) {
      if (name === "password" && link.password && Object.prototype.hasOwnProperty.call(req.body, "password"))
        req.body.password = null;
      else if (name === "use_gateway" && Object.prototype.hasOwnProperty.call(req.body, "use_gateway"))
        req.body.use_gateway = false;
		else if (name === "include_player" && Object.prototype.hasOwnProperty.call(req.body, "include_player"))
			req.body.include_player = false;
      else if (name === "paid" && Object.prototype.hasOwnProperty.call(req.body, name))
        req.body[name] = false;
      else if ((name === "directory_category_id" || name === "payment_core_id" || name === "payment_amount") && Object.prototype.hasOwnProperty.call(req.body, name))
        req.body[name] = null;
      else if ((name === "fintag_ican_xcb" || name === "fintag_defi_fee") && Object.prototype.hasOwnProperty.call(req.body, name) && link[name] !== null && link[name] !== undefined)
        req.body[name] = null;
      else {
        delete req.body[name];
        return;
      }
    }
    if (value === link[name] && name !== "password") {
      delete req.body[name];
      return;
    }
    if (name === "expire_in" && link.expire_in)
      if (Math.abs(differenceInSeconds(utils.parseDatetime(value), utils.parseDatetime(link.expire_in))) < 60)
          return;
    if (name === "password")
      if (value && value.replace(/•/ig, "").length === 0) {
        delete req.body.password;
        return;
      }
    if (name === "use_gateway" || name === "include_player" || name === "paid") {
      req.body[name] = normalizeGatewayValue(value);
      if (req.body[name] === !!link[name]) {
        delete req.body[name];
        return;
      }
    }
    if (name === "fintag_defi_fee" && value && link.fintag_defi_fee !== null && link.fintag_defi_fee !== undefined && Number(value).toFixed(2) === Number(link.fintag_defi_fee).toFixed(2)) {
      delete req.body.fintag_defi_fee;
      return;
    }
    isChanged = true;
  });

  if (!isChanged) {
    throw new CustomError("Should at least update one field.");
  }

  const { address, target, description, expire_in, password, fintag_ican_xcb, fintag_defi_fee } = req.body;
  const hasUseGateway = Object.prototype.hasOwnProperty.call(req.body, "use_gateway");
  const use_gateway = hasUseGateway ? req.body.use_gateway : !!link.use_gateway;
	const hasIncludePlayer = Object.prototype.hasOwnProperty.call(req.body, "include_player");
	const include_player = hasIncludePlayer ? req.body.include_player : !!link.include_player;
  const hasFintagIcanXcb = Object.prototype.hasOwnProperty.call(req.body, "fintag_ican_xcb");
  const hasFintagDefiFee = Object.prototype.hasOwnProperty.call(req.body, "fintag_defi_fee");
  const discoveryNames = ["directory_category_id", "paid", "payment_core_id", "payment_amount"];
  const discoveryUpdate = Object.fromEntries(discoveryNames.filter(name => Object.prototype.hasOwnProperty.call(req.body, name)).map(name => [name, req.body[name]]));
  if (Object.keys(discoveryUpdate).length && !utils.hasProAccess(req.user)) {
    throw new CustomError("Directory listings and paid links are available with Pro.", 403);
  }
  const resultingPaid = discoveryUpdate.paid ?? !!link.paid;
  const resultingCoreId = discoveryUpdate.payment_core_id ?? link.payment_core_id;
  const resultingAmount = discoveryUpdate.payment_amount ?? link.payment_amount;
  const resultingCategory = discoveryUpdate.directory_category_id ?? link.directory_category_id;
  if (resultingPaid && (!resultingCoreId || !resultingAmount)) {
    throw new CustomError("Paid links require a valid Core ID and USDX amount.", 400);
  }
  if (resultingPaid && submittedPassword) {
    const error = "Disable the paid link before setting a password.";
    res.locals.errors = { ...(res.locals.errors || {}), password: error };
    throw new CustomError(error, 400);
  }
  if ((resultingPaid || resultingCategory) && (password || link.password && password !== null)) {
    throw new CustomError("Password-protected links cannot be public, paid, or listed in the directory.", 400);
  }
  if (address) {
    assertCanUseCustomAddress(req.user);
  }
  if (password) {
    assertCanUsePasswordProtection(req.user);
  }
  if (expire_in) {
    assertCanSetExpiration(req.user);
  }
  if (hasFintagIcanXcb || hasFintagDefiFee) {
    assertCanUseFintag(req.user);
  }
  if (hasUseGateway || utils.hasProAccess(req.user)) assertCanUseGatewayTarget(target || link.target, use_gateway, req.user);
	const payment_format = utils.hasProAccess(req.user) || hasUseGateway || Object.prototype.hasOwnProperty.call(req.body, "payment_format")
		? await paymentFormats.resolve(target || link.target, use_gateway, req.body.payment_format, utils.hasProAccess(req.user), link.payment_format)
		: link.payment_format;
	if (hasIncludePlayer) assertCanIncludePlayer(target || link.target, include_player, req.user);

  const targetDomain = target && utils.removeWww(URL.parse(target).hostname);
  const tasks = await Promise.all([
    address &&
      query.link.find({
        address,
        ...getExistingLinkDomainMatch(link)
      }),
    target && validators.bannedDomain(targetDomain),
    target && validators.bannedHost(targetDomain)
  ]);

  // Check if custom link already exists
  if (tasks[0]) {
    const error = "Custom URL is already in use.";
    res.locals.errors = { address: error };
    throw new CustomError("Custom URL is already in use.");
  }

  // Update link
  const [updatedLink] = await query.link.update(
    {
      id: link.id
    },
    {
      ...(address && { address }),
      ...(description && { description }),
      ...(target && { target }),
      ...(hasUseGateway && { use_gateway }),
		payment_format,
		...(hasIncludePlayer && { include_player }),
      ...(hasFintagIcanXcb && { fintag_ican_xcb }),
      ...(hasFintagDefiFee && { fintag_defi_fee: normalizeOptionalFintagFee(fintag_defi_fee) }),
      ...(expire_in && { expire_in }),
      ...discoveryUpdate,
      ...((password || password === null) && { password })
    }
  );
	if (Object.prototype.hasOwnProperty.call(req.body, "directory_subcategory_ids")) {
		await query.link.setLinkDirectorySubcategories(link.id, normalizeSubcategoryIds(req.body.directory_subcategory_ids));
	}

  if (req.isHTML) {
    const categories = await query.link.getDirectoryCategories();
		const selectedSubcategories = await query.link.getLinkDirectorySubcategories(updatedLink.id);
		const selectedSubcategoryIds = new Set(selectedSubcategories.map(item => Number(item.subcategory_id)));
		const subcategories = (await query.link.getDirectorySubcategories())
			.filter(item => !item.adult || !!req.user.adult_content_enabled);
		const selectedTopicSummary = subcategories
			.filter(item => selectedSubcategoryIds.has(Number(item.id)) && Number(item.category_id) === Number(updatedLink.directory_category_id))
			.map(item => item.name).sort((a, b) => a.localeCompare(b)).join(", ");
    res.render("partials/links/edit", {
      swap_oob: true,
      success: "Link has been updated.",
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
			category_selected: Number(item.category_id) === Number(updatedLink.directory_category_id)
		})),
		has_directory_subcategories: subcategories.some(item => Number(item.category_id) === Number(updatedLink.directory_category_id)),
		selected_topic_summary: selectedTopicSummary,
      directory_categories_main: categories.filter(category => category.name !== "Other").map(category => ({
        ...category, selected: Number(category.id) === Number(updatedLink.directory_category_id)
      })),
      directory_category_other: categories.filter(category => category.name === "Other").map(category => ({
        ...category, selected: Number(category.id) === Number(updatedLink.directory_category_id)
      }))[0],
      payment_portal_fee_percent: env.PAYMENT_PORTAL_FEE_PERCENT,
      ...utils.sanitize.link_html({ ...updatedLink }),
    });
    return;
  }

  return res.status(200).send(utils.sanitize.link({ ...updatedLink }));
};

async function editAdmin(req, res) {
  const link = await query.link.find({
    uuid: req.params.id,
    ...(!utils.isAdmin(req.user) && { user_id: req.user.id })
  });

  if (!link) {
    throw new CustomError("Link was not found.");
  }

  const submittedPassword = typeof req.body.password === "string" &&
    req.body.password.replace(/•/g, "").length > 0;
  let isChanged = false;
  [
    [req.body.address, "address"],
    [req.body.target, "target"],
    [req.body.description, "description"],
    [req.body.expire_in, "expire_in"],
    [req.body.password, "password"],
    [req.body.use_gateway, "use_gateway"],
	[req.body.payment_format, "payment_format"],
	[req.body.include_player, "include_player"],
    [req.body.fintag_ican_xcb, "fintag_ican_xcb"],
    [req.body.fintag_defi_fee, "fintag_defi_fee"],
    [req.body.directory_category_id, "directory_category_id"],
	[req.body.directory_subcategory_ids, "directory_subcategory_ids"],
    [req.body.paid, "paid"],
    [req.body.payment_core_id, "payment_core_id"],
    [req.body.payment_amount, "payment_amount"]
  ].forEach(([value, name]) => {
    if (!value) {
      if (name === "password" && link.password && Object.prototype.hasOwnProperty.call(req.body, "password"))
        req.body.password = null;
      else if (name === "use_gateway" && Object.prototype.hasOwnProperty.call(req.body, "use_gateway"))
        req.body.use_gateway = false;
		else if (name === "include_player" && Object.prototype.hasOwnProperty.call(req.body, "include_player"))
			req.body.include_player = false;
      else if (name === "paid" && Object.prototype.hasOwnProperty.call(req.body, name))
        req.body[name] = false;
      else if ((name === "directory_category_id" || name === "payment_core_id" || name === "payment_amount") && Object.prototype.hasOwnProperty.call(req.body, name))
        req.body[name] = null;
      else if ((name === "fintag_ican_xcb" || name === "fintag_defi_fee") && Object.prototype.hasOwnProperty.call(req.body, name) && link[name] !== null && link[name] !== undefined)
        req.body[name] = null;
      else {
        delete req.body[name];
        return;
      }
    }
    if (value === link[name] && name !== "password") {
      delete req.body[name];
      return;
    }
    if (name === "expire_in" && link.expire_in)
      if (Math.abs(differenceInSeconds(utils.parseDatetime(value), utils.parseDatetime(link.expire_in))) < 60)
          return;
    if (name === "password")
      if (value && value.replace(/•/ig, "").length === 0) {
        delete req.body.password;
        return;
      }
    if (name === "use_gateway" || name === "include_player" || name === "paid") {
      req.body[name] = normalizeGatewayValue(value);
      if (req.body[name] === !!link[name]) {
        delete req.body[name];
        return;
      }
    }
    if (name === "fintag_defi_fee" && value && link.fintag_defi_fee !== null && link.fintag_defi_fee !== undefined && Number(value).toFixed(2) === Number(link.fintag_defi_fee).toFixed(2)) {
      delete req.body.fintag_defi_fee;
      return;
    }
    isChanged = true;
  });

  if (!isChanged) {
    throw new CustomError("Should at least update one field.");
  }

  const { address, target, description, expire_in, password, fintag_ican_xcb, fintag_defi_fee } = req.body;
  const hasUseGateway = Object.prototype.hasOwnProperty.call(req.body, "use_gateway");
  const use_gateway = hasUseGateway ? req.body.use_gateway : !!link.use_gateway;
	const hasIncludePlayer = Object.prototype.hasOwnProperty.call(req.body, "include_player");
	const include_player = hasIncludePlayer ? req.body.include_player : !!link.include_player;
  const hasFintagIcanXcb = Object.prototype.hasOwnProperty.call(req.body, "fintag_ican_xcb");
  const hasFintagDefiFee = Object.prototype.hasOwnProperty.call(req.body, "fintag_defi_fee");
  const discoveryNames = ["directory_category_id", "paid", "payment_core_id", "payment_amount"];
  const discoveryUpdate = Object.fromEntries(discoveryNames.filter(name => Object.prototype.hasOwnProperty.call(req.body, name)).map(name => [name, req.body[name]]));
  const resultingPaid = discoveryUpdate.paid ?? !!link.paid;
  const resultingCoreId = discoveryUpdate.payment_core_id ?? link.payment_core_id;
  const resultingAmount = discoveryUpdate.payment_amount ?? link.payment_amount;
  const resultingCategory = discoveryUpdate.directory_category_id ?? link.directory_category_id;
  if (resultingPaid && (!resultingCoreId || !resultingAmount)) {
    throw new CustomError("Paid links require a valid Core ID and USDX amount.", 400);
  }
  if (resultingPaid && submittedPassword) {
    const error = "Disable the paid link before setting a password.";
    res.locals.errors = { ...(res.locals.errors || {}), password: error };
    throw new CustomError(error, 400);
  }
  if ((resultingPaid || resultingCategory) && (password || link.password && password !== null)) {
    throw new CustomError("Password-protected links cannot be public, paid, or listed in the directory.", 400);
  }
  if (address) {
    assertCanUseCustomAddress(req.user);
  }
  if (password) {
    assertCanUsePasswordProtection(req.user);
  }
  if (expire_in) {
    assertCanSetExpiration(req.user);
  }
  if (hasFintagIcanXcb || hasFintagDefiFee) {
    assertCanUseFintag(req.user);
  }
  if (hasUseGateway || utils.hasProAccess(req.user)) assertCanUseGatewayTarget(target || link.target, use_gateway, req.user);
	const payment_format = utils.hasProAccess(req.user) || hasUseGateway || Object.prototype.hasOwnProperty.call(req.body, "payment_format")
		? await paymentFormats.resolve(target || link.target, use_gateway, req.body.payment_format, utils.hasProAccess(req.user), link.payment_format)
		: link.payment_format;
	if (hasIncludePlayer) assertCanIncludePlayer(target || link.target, include_player, req.user);

  const targetDomain = target && utils.removeWww(URL.parse(target).hostname);
  const tasks = await Promise.all([
    address &&
      query.link.find({
        address,
        ...getExistingLinkDomainMatch(link)
      }),
    target && validators.bannedDomain(targetDomain),
    target && validators.bannedHost(targetDomain)
  ]);

  // Check if custom link already exists
  if (tasks[0]) {
    const error = "Custom URL is already in use.";
    res.locals.errors = { address: error };
    throw new CustomError("Custom URL is already in use.");
  }

  // Update link
  const [updatedLink] = await query.link.update(
    {
      id: link.id
    },
    {
      ...(address && { address }),
      ...(description && { description }),
      ...(target && { target }),
      ...(hasUseGateway && { use_gateway }),
		payment_format,
		...(hasIncludePlayer && { include_player }),
      ...(hasFintagIcanXcb && { fintag_ican_xcb }),
      ...(hasFintagDefiFee && { fintag_defi_fee: normalizeOptionalFintagFee(fintag_defi_fee) }),
      ...(expire_in && { expire_in }),
      ...discoveryUpdate,
      ...((password || password === null) && { password })
    }
  );
	if (Object.prototype.hasOwnProperty.call(req.body, "directory_subcategory_ids")) {
		await query.link.setLinkDirectorySubcategories(link.id, normalizeSubcategoryIds(req.body.directory_subcategory_ids));
	}

	if (req.isHTML) {
		res.setHeader("HX-Trigger", "reloadMainTable");
		return res.status(204).end();
	}

  return res.status(200).send(utils.sanitize.link({ ...updatedLink }));
};

async function remove(req, res) {
  const { error, isRemoved, link } = await query.link.remove({
    uuid: req.params.id,
    ...(!utils.isAdmin(req.user) && { user_id: req.user.id })
  });

  if (!isRemoved) {
    const messsage = error || "Could not delete the link.";
    throw new CustomError(messsage);
  }

  if (req.isHTML) {
    res.setHeader("HX-Reswap", "outerHTML");
    res.setHeader("HX-Trigger", "reloadMainTable");
    res.render("partials/links/dialog/delete_success", {
      link: utils.getShortURL(link.address, link.domain || link.domain_name).link,
    });
    return;
  }

  return res
    .status(200)
    .send({ message: "Link has been deleted successfully." });
};

function reportFormLocals(req, res, next) {
  res.locals.link_value = String(req.body.link || "").replace(/^https?:\/\//i, "");
  res.locals.abuse_subject = req.body.abuse_subject;
  res.locals.abuse_subjects = ABUSE_SUBJECTS.map(subject => ({
    subject,
    selected: subject === req.body.abuse_subject
  }));
  next();
}

function parseReportedShortLink(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (!raw.includes("/") && !raw.includes(":")) {
    return { address: raw, host: null };
  }

  try {
    const normalized = /^(?:https?:)?\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL.URL(normalized);
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length !== 1) return null;
    return {
      address: decodeURIComponent(parts[0]).replace(/\+$/, ""),
      host: utils.removeWww(parsed.host).toLowerCase()
    };
  } catch {
    return null;
  }
}

async function findReportedLink(value) {
  const parsed = parseReportedShortLink(value);
  if (!parsed) return null;
  return query.link.findByShortAddress(parsed);
}

async function reportLookup(req, res) {
  const link = await findReportedLink(req.query.link);
  if (req.isHTML) {
    res.render("partials/report/link_status", {
      email_mode: req.query.email_mode === "true",
      verified: !!link,
      message: link
        ? "Link found. You can send the abuse report."
        : "We could not find this shortened link."
    });
    return;
  }

  if (!link) throw new CustomError("We could not find this shortened link.", 404);
  const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name);
  res.send({ valid: true, link: shortURL.link });
}

async function report(req, res) {
  const link = await findReportedLink(req.body.link);
  if (!link) throw new CustomError("We could not find this shortened link.", 404);

  const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name);

  try {
    await transporter.sendReportEmail({
      link: shortURL.url,
      subject: req.body.abuse_subject,
      sender_email: req.user.email
    });
  } catch (error) {
    if (!req.isHTML) throw error;

    res.render("partials/report/email_form", {
      abuse_subjects: ABUSE_SUBJECTS.map(subject => ({
        subject,
        selected: subject === req.body.abuse_subject
      })),
      email_fallback_message:
        "We could not send your report through the form. Please send it directly by email instead.",
      email_link_verified: true,
      link_value: String(req.body.link || "").replace(/^https?:\/\//i, "")
    });
    return;
  }

  if (req.isHTML) {
    res.render("partials/report/form", {
      message: "Report was received. We'll take actions shortly."
    });
    return;
  }

  return res
    .status(200)
    .send({ message: "Thanks for the report, we'll take actions shortly." });
};

async function ban(req, res) {
  const { id } = req.params;

  const update = {
    banned_by_id: req.user.id,
    banned: true
  };

  // 1. check if link exists
  const link = await query.link.find({ uuid: id });

  if (!link) {
    throw new CustomError("No link has been found.", 400);
  }

  if (link.banned) {
    throw new CustomError("Link has been banned already.", 400);
  }

  const tasks = [];

  // 2. ban link
  tasks.push(query.link.update({ uuid: id }, update));

	const domain = /^https?:\/\//i.test(link.target) ? utils.removeWww(new URL.URL(link.target).hostname) : null;

  // 3. ban target's domain
  if (domain && req.body.domain) {
    tasks.push(query.domain.add({ ...update, address: domain }));
  }

  // 4. ban target's host
  if (domain && req.body.host) {
    const dnsRes = await dnsLookup(domain).catch(() => {
      throw new CustomError("Couldn't fetch DNS info.");
    });
    const host = dnsRes?.address;
    tasks.push(query.host.add({ ...update, address: host }));
  }

  // 5. ban link owner
  if (req.body.user && link.user_id) {
    tasks.push(query.user.update({ id: link.user_id }, update));
  }

  // 6. ban all of owner's links
  if (req.body.userLinks && link.user_id) {
    tasks.push(query.link.update({ user_id: link.user_id }, update));
  }

  // 7. wait for all tasks to finish
  await Promise.all(tasks).catch((err) => {
    throw new CustomError("Couldn't ban entries.");
  });

  // 8. send response
  if (req.isHTML) {
    res.setHeader("HX-Reswap", "outerHTML");
    res.setHeader("HX-Trigger", "reloadMainTable");
    res.render("partials/links/dialog/ban_success", {
      link: utils.getShortURL(link.address, link.domain || link.domain_name).link,
    });
    return;
  }

  return res.status(200).send({ message: "Banned link successfully." });
};

const paymentParameters = ["request_id", "transaction_id", "tx_hash", "coreport"];
function callbackParameters(req) {
	return req.query.coreport === "return"
		? [...paymentParameters, "amount", "asset", "action", "status"]
		: paymentParameters;
}

async function checkoutPaidLink(req, res) {
	const { domain, link } = await getShortLinkFromRequest(req);
	if (!link?.paid || link.banned || link.password) throw new CustomError("Paid link not found.", 404);
	const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name || domain?.address);
	const returnURL = new URL.URL(appendQueryParameters(shortURL.url, req.query, callbackParameters(req)));
	return coreport.start(res, { link, returnURL });
}

async function redirect(req, res, next) {
  const isPreservedUrl = utils.preservedURLs.some(
    item => item === req.path.replace("/", "")
  );

  if (isPreservedUrl) return next();

  const { domain, link } = await getShortLinkFromRequest(req);

  // 3. When no link, if has domain redirect to domain's homepage
  // otherwise redirect to 404
  if (!link) {
    return res.redirect(domain?.homepage || "/404");
  }

  // 4. If link is banned, redirect to banned page.
  if (link.banned) {
    return res.redirect("/banned");
  }

	if (link.paid) {
		const receipt = await coreport.receipt(req, res, { link_id: link.id });
		const unlocked = receipt?.transaction_id && await query.link.claimPaidLinkPayment(link.id, receipt.transaction_id);
		if (!unlocked) {
			const { blo } = await import("@blockchainhub/blo");
			const receiver = ICAN.electronicFormat(link.payment_core_id || "").toLowerCase();
			const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name || domain?.address);
			const action = "/api/coreport/links/" + encodeURIComponent(link.address);
			const checkoutURL = new URL.URL(action, shortURL.url);
			for (const { name, value } of getForwardedQueryParameters(req.query, callbackParameters(req))) {
				checkoutURL.searchParams.append(name, value);
			}
			return res.status(402).render("paid", {
				title: "Paid link",
				link: shortURL.link,
				description: link.description,
				amount_formatted: utils.formatCurrency(link.payment_amount, coreport.CURRENCY),
				payment_available: coreport.available(link),
				coreport_pending: !!receipt && !receipt.transaction_id,
				checkout_action: checkoutURL.pathname + checkoutURL.search,
				collector_core_id_print: ICAN.printFormat(receiver),
				collector_identicon: blo(receiver, { size: 96 })
			});
		}
	}

  // 5. If wants to see link info, then redirect
  const isRequestingInfo = /.*\+$/gi.test(req.params.id);
  if (isRequestingInfo && !link.password) {
    if (req.isHTML) {
      res.render("url_info", {
        title: "Short link information",
        target: link.target,
        link: utils.getShortURL(link.address, link.domain || link.domain_name).link
      });
      return;
    }
    return res.send({ target: link.target });
  }

  // 6. If link is protected, redirect to password page
  if (link.password) {
    const utm = getUTMParameters(req.query);
    const redirectTarget = getGatewayTarget(
      appendQueryParameters(link.target, req.query),
      link.use_gateway,
		link.payment_format
    );
    if ("authorization" in req.headers) {
      const auth = req.headers.authorization;
      const firstSpace = auth.indexOf(" ");
      if (firstSpace !== -1) {
        const method = auth.slice(0, firstSpace);
        const payload = auth.slice(firstSpace + 1);
        if (method === "Basic") {
          const decoded = Buffer.from(payload, "base64").toString("utf8");
          const colon = decoded.indexOf(":");
          if (colon !== -1) {
            const password = decoded.slice(colon + 1);
            await runProtectedPasswordRateLimit(req, res);
            const matches = await bcrypt.compare(password, link.password);
            if (matches) return renderFintagRedirect(req, res, link, redirectTarget);
          }
        }
      }
    }
    res.render("protected", {
      title: "Protected short link",
      id: link.uuid,
      ...utm,
      forward_query: getForwardedQueryParameters(req.query)
    });
    return;
  }

  // 7. Create link visit
  const isBot = isbot(req.headers["user-agent"]);
  if (link.user_id && !isBot) {
    queue.visit.add({
      userAgent: req.headers["user-agent"],
      ip: req.ip,
      country: req.get("cf-ipcountry"),
      referrer: req.get("Referrer"),
      link,
      source: "normal",
      utm: getUTMParameters(req.query)
    });
  }

  // 8. Redirect to target
  const redirectTarget = getGatewayTarget(
    appendQueryParameters(
      link.target,
      req.query,
			link.paid ? callbackParameters(req) : ["request_id", "transaction_id", "tx_hash"]
    ),
    link.use_gateway,
		link.payment_format
  );
	return renderMagnetPlayer(req, res, link, redirectTarget);
};

async function qr(req, res) {
  const { domain, link } = await getShortLinkFromRequest(req);

  if (!link) {
    return res.redirect(domain?.homepage || "/404");
  }

  if (link.banned) {
    return res.redirect("/banned");
  }

  const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name || domain?.address);

  if (link.password) {
    return res.render("qr", {
      title: "QR code",
      link: shortURL.link,
      url: shortURL.url,
      qr_url: `${shortURL.url}/qr`,
      address: link.address,
      destination: getQRDestination(link),
      id: link.uuid,
      protected_qr: true,
      unlock_label: "Unlock & Show",
      ...getUTMParameters(req.query),
    });
  }

  const isBot = isbot(req.headers["user-agent"]);
  if (link.user_id && !isBot) {
    queue.visit.add({
      userAgent: req.headers["user-agent"],
      ip: req.ip,
      country: req.get("cf-ipcountry"),
      referrer: req.get("Referrer"),
      link,
      source: "qr",
      utm: getUTMParameters(req.query)
    });
  }

  return res.render("qr", {
    title: "QR code",
    link: shortURL.link,
    url: shortURL.url,
    qr_url: `${shortURL.url}/qr`,
    address: link.address,
    destination: getQRDestination(link),
  });
}

async function redirectProtected(req, res) {
  // 1. Get link
  const uuid = req.params.id;
  const link = await applyOwnerProAccess(await query.link.find({ uuid }));

  // 2. Throw error if no link
  if (!link || link.paid || !link.password) {
    throw new CustomError("Couldn't find the link.", 400);
  }

  // 3. Check if password matches
  const matches = await bcrypt.compare(req.body.password, link.password);

  if (!matches) {
    throw new CustomError("Password is not correct.", 401);
  }

  // 4. Create visit
  if (link.user_id) {
    queue.visit.add({
      userAgent: req.headers["user-agent"],
      ip: req.ip,
      country: req.get("cf-ipcountry"),
      referrer: req.get("Referrer"),
      link,
      source: req.body.intent === "qr" ? "qr" : "normal",
      utm: getUTMParameters(req.body)
    });
  }

  // 5. Send target
  const redirectTarget = getGatewayTarget(
    appendQueryParameters(link.target, req.body, ["password", "intent"]),
    link.use_gateway,
		link.payment_format
  );
  if (req.body.intent === "qr") {
    const shortURL = utils.getShortURL(link.address, link.domain || link.domain_name);
    res.render("partials/qr/code", {
      url: shortURL.url,
      destination: getQRDestination({ ...link, password: null }),
    });
    return;
  }

	if (req.isHTML && link.include_player && getTargetProtocol(redirectTarget) === "magnet") {
		return res.render("partials/magnet_player", { target: redirectTarget });
	}

  if (req.isHTML) {
    res.setHeader("HX-Redirect", redirectTarget);
    res.render("partials/protected/form", {
      id: link.uuid,
      message: "Redirecting...",
    });
    return;
  }
  return res.status(200).send({ target: redirectTarget });
};

async function redirectCustomDomainHomepage(req, res, next) {
  const host = utils.removeWww(req.headers.host);
  if (host === env.DEFAULT_DOMAIN) {
    next();
    return;
  }

  const path = req.path;
  const pathName = path.replace("/", "").split("/")[0];
  if (
    path === "/" ||
    utils.preservedURLs.includes(pathName)
  ) {
    // Check database domains first
    let domain = await query.domain.find({ address: host });

    // If not found in database, check additional domains from environment
    if (!domain) {
      const additionalDomains = utils.getAdditionalDomains();
      if (additionalDomains.includes(host)) {
        domain = {
          address: host,
          homepage: `https://${host}`
        };
      }
    }

    if (domain?.homepage) {
      res.redirect(302, domain.homepage);
      return;
    }
  }

  next();
};

async function stats(req, res) {
  const { user } = req;
  const uuid = req.params.id;

  const link = await query.link.find({
    ...(!utils.isAdmin(user) && { user_id: user.id }),
    uuid
  });

  if (!link) {
    if (req.isHTML) {
      res.setHeader("HX-Redirect", "/404");
      res.status(200).send("");
      return;
    }
    throw new CustomError("Link could not be found.");
  }

  const stats = await query.visit.find({ link_id: link.id }, link.visit_count);

  if (!stats) {
    throw new CustomError("Could not get the short link stats. Try again later.");
  }

  if (req.isHTML) {
    res.render("partials/stats", {
      link: utils.sanitize.link_html(link),
      stats,
      map,
    });
    return;
  }

  return res.status(200).send({
    ...stats,
    ...utils.sanitize.link(link)
  });
};

module.exports = {
  ban,
  create,
  edit,
  editAdmin,
  favorite,
  get,
  getAdmin,
  remove,
  report,
  reportFormLocals,
  reportLookup,
  stats,
  lookup,
  lookupProtected,
  qr,
	checkoutPaidLink,
  redirect,
  redirectProtected,
  redirectCustomDomainHomepage,
  __proGuards: {
		applyOwnerProAccess,
    getDefaultLinkExpiry,
    getCreateExpireIn,
    normalizeOptionalFintagFee,
    assertCanUseCustomAddress,
    assertCanUsePasswordProtection,
    assertCanSetExpiration,
    assertCanFavorite,
    assertCanUseFintag,
    assertCanUseGatewayTarget,
	assertCanIncludePlayer,
    appendUTMParameters,
    appendQueryParameters,
    getForwardedQueryParameters,
    getUTMParameters,
  },
  __reportTesting: {
    parseReportedShortLink,
  },
}
