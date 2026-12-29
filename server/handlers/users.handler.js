const admin = require("./admin.handler");
const { addMonths } = require("date-fns");

const betterAuth = require("../better-auth");
const query = require("../queries");
const utils = require("../utils");

function parseMembershipDate(value, fallback) {
	if (!value) return fallback;

	const date = new Date(value);
	if (Number.isNaN(date.getTime())) {
		throw new utils.CustomError("Enter a valid date and time.", 400);
	}

	return date;
}

function getDefaultProExpiration(now = new Date()) {
	return addMonths(now, 1);
}

async function get(req, res) {
  const domains = await query.domain.get({ user_id: req.user.id });
  const isPro = utils.hasProAccess(req.user);

  const data = {
    apikey: req.user.apikey,
    admin: utils.isAdmin(req.user),
    email: req.user.email,
    pro: isPro,
    pro_status: req.user.pro_status,
    pro_expires_at: req.user.pro_expires_at,
    api_key_limit: utils.getApiKeyLimit(req.user),
    features: utils.getProFeatureAccess(req.user),
	adult_content_enabled: !!req.user.adult_content_enabled,
    domains: domains.map(d => ({ domain: d.address, id: d.uuid, homepage: d.homepage, custom: true })).sort((a, b) => a.domain.localeCompare(b.domain))
  };

  return res.status(200).send(data);
};

async function updateAdultPreference(req, res) {
	const submitted = Array.isArray(req.body.adult_content_enabled)
		? req.body.adult_content_enabled.at(-1)
		: req.body.adult_content_enabled;
	const enabled = submitted === true || submitted === "true" || submitted === "1" || submitted === "on";
	await query.user.update({ id: req.user.id }, { adult_content_enabled: enabled });
	if (req.isHTML) return res.redirect("/settings");
	res.send({ adult_content_enabled: enabled });
}

async function remove(req, res) {
  if (utils.isAdmin(req.user)) {
    const error = "Admin accounts cannot be deleted.";
    if (req.isHTML) {
      res.status(403).render("partials/settings/delete_account", {
        user: req.user,
        is_pro: utils.hasProAccess(req.user),
        error,
      });
      return;
    }

    res.status(403).send({ error });
    return;
  }

  const confirmEmail = String(req.body?.confirm_email || "").trim().toLowerCase();
	const identifier = String(req.user.coreId || req.user.email || "").trim().toLowerCase();

	if (confirmEmail !== identifier) {
		const error = req.user.coreId ? "Type your Core ID exactly to delete this account." : "Type your account email exactly to delete this account.";
    if (req.isHTML) {
      res.status(400).render("partials/settings/delete_account", {
        confirm_email: req.body?.confirm_email || "",
        user: req.user,
        is_pro: utils.hasProAccess(req.user),
        errors: {
          confirm_email: error,
        },
      });
      return;
    }

    res.status(400).send({ error });
    return;
  }

  await betterAuth.removeAuthUserByEmail(req.user.email);
  await query.user.remove(req.user);

  if (req.isHTML) {
    utils.deleteCurrentToken(res);
    res.setHeader("HX-Trigger-After-Swap", "redirectToHomepage");
    res.render("partials/settings/delete_account", {
      success: "Account has been deleted. Logging out..."
    });
    return;
  }

  return res.status(200).send("OK");
};

async function removeByAdmin(req, res) {
  const user = await query.user.find({ id: req.params.id });

  if (!user) {
    const message = "Could not find the user.";
    if (req.isHTML) {
      return res.render("partials/admin/dialog/message", {
        layout: false,
        message
      });
    } else {
      return res.status(400).send({ message });
    }
  }

  await betterAuth.removeAuthUserByEmail(user.email);
  await query.user.remove(user);

  if (req.isHTML) {
    res.setHeader("HX-Reswap", "outerHTML");
    res.setHeader("HX-Trigger", "reloadMainTable");
    res.render("partials/admin/dialog/delete_user_success", {
      email: user.email,
    });
    return;
  }

  return res.status(200).send({ message: "User has been deleted successfully." });
};

async function getAdmin(req, res) {
	const { limit, skip } = req.context;
  const { role, search } = req.query;
  const verified = utils.parseBooleanQuery(req.query.verified);
  const banned = utils.parseBooleanQuery(req.query.banned);
  const domains = utils.parseBooleanQuery(req.query.domains);
  const links = utils.parseBooleanQuery(req.query.links);
  const pro = utils.parseBooleanQuery(req.query.pro);

  const match = {
    ...(verified !== undefined && { verified }),
    ...(banned !== undefined && { banned }),
  };

  const [data, total] = await Promise.all([
    query.user.getAdmin(match, { limit, search, domains, links, pro, role, skip }),
    query.user.totalAdmin(match, { search, domains, links, pro, role })
  ]);

  const users = data.map(utils.sanitize.user_admin);

  if (req.isHTML) {
		return admin.results(req, res, "users", users, total);
  }

  return res.send({
    total,
    limit,
    skip,
    data: users,
  });
};

async function ban(req, res) {
  const { id } = req.params;

  const update = {
    banned_by_id: req.user.id,
    banned: true
  };

  // 1. check if user exists
  const user = await query.user.find({ id });

  if (!user) {
    throw new CustomError("No user has been found.", 400);
  }

  if (user.banned) {
    throw new CustomError("User has been banned already.", 400);
  }

  const tasks = [];

  // 2. ban user
  tasks.push(query.user.update({ id }, update));

  // 3. ban user links
  if (req.body.links) {
    tasks.push(query.link.update({ user_id: id }, update));
  }

  // 4. ban user domains
  if (req.body.domains) {
    tasks.push(query.domain.update({ user_id: id }, update));
  }

  // 5. wait for all tasks to finish
  await Promise.all(tasks).catch((err) => {
    throw new CustomError("Couldn't ban entries.");
  });

  // 6. send response
  if (req.isHTML) {
    res.setHeader("HX-Reswap", "outerHTML");
    res.setHeader("HX-Trigger", "reloadMainTable");
    res.render("partials/admin/dialog/ban_user_success", {
      email: user.email,
    });
    return;
  }

  return res.status(200).send({ message: "Banned user successfully." });
}

async function grantPro(req, res) {
	const user = await query.user.find({ id: req.params.id });
	if (!user) throw new utils.CustomError("No user has been found.", 400);
	res.locals.email = user.email;
	res.locals.id = user.id;
	res.locals.expires_at = req.body.expires_at;

	const now = new Date();
	const expiration = parseMembershipDate(req.body.expires_at, getDefaultProExpiration(now));
	if (expiration <= now) {
		throw new utils.CustomError("The Pro expiration must be in the future.", 400);
	}

	await query.user.update({ id: user.id }, {
		pro_status: "pro",
		pro_started_at: utils.dateToUTC(now),
		pro_expires_at: utils.dateToUTC(expiration)
	});

	if (req.isHTML) {
		res.setHeader("HX-Trigger", "reloadMainTable");
		res.render("partials/admin/dialog/pro_membership_success", {
			action: "granted",
			email: user.email,
			until: expiration.toLocaleString("en")
		});
		return;
	}

	res.send({ message: "Pro membership granted.", pro_expires_at: expiration.toISOString() });
}

async function suspendPro(req, res) {
	const user = await query.user.find({ id: req.params.id });
	if (!user) throw new utils.CustomError("No user has been found.", 400);
	res.locals.email = user.email;
	res.locals.id = user.id;
	res.locals.suspended_from = req.body.suspended_from;

	const now = new Date();
	const suspendedFrom = parseMembershipDate(req.body.suspended_from, now);
	const immediate = suspendedFrom <= now;
	const update = immediate
		? { pro_status: "free", pro_started_at: null, pro_expires_at: null }
		: { pro_expires_at: utils.dateToUTC(suspendedFrom) };

	await query.user.update({ id: user.id }, update);

	if (req.isHTML) {
		res.setHeader("HX-Trigger", "reloadMainTable");
		res.render("partials/admin/dialog/pro_membership_success", {
			action: immediate ? "suspended" : "scheduled for suspension",
			email: user.email,
			...(!immediate && { from: suspendedFrom.toLocaleString("en") })
		});
		return;
	}

	res.send({
		message: immediate ? "Pro membership suspended." : "Pro membership suspension scheduled.",
		suspended_from: immediate ? now.toISOString() : suspendedFrom.toISOString()
	});
}

async function create(req, res) {
  req.body.password = null;
  const user = await query.user.create(req.body);

  if (req.isHTML) {
    res.setHeader("HX-Trigger", "reloadMainTable");
    res.render("partials/admin/dialog/create_user_success", {
      email: user.email,
    });
    return;
  }

  return res.status(201).send({ message: "The user has been created successfully." });
}

module.exports = {
	__proMembership: { getDefaultProExpiration, parseMembershipDate },
  ban,
  create,
  get,
  getAdmin,
	grantPro,
  remove,
  removeByAdmin,
	suspendPro,
	updateAdultPreference,
}
