const { randomUUID } = require("node:crypto");

const betterAuth = require("../better-auth");
const query = require("../queries");
const utils = require("../utils");
const redis = require("../redis");
const env = require("../env");

const CustomError = utils.CustomError;

function apiKeyRenderData(user, apiKeys, apiKeyLimit, extra = {}) {
  return {
    api_key_limit: apiKeyLimit,
    api_key_count: apiKeys.length,
    api_keys: apiKeys,
		api_key_in_grace: utils.isInProGracePeriod(user),
    api_key_can_create: apiKeys.length < apiKeyLimit,
    api_key_description_suggestion: utils.generateApiKeyDescription(),
    ...extra,
  };
}

function generateApiKeySecret() {
  return `432pk-${randomUUID()}`;
}

function authenticate(isStrict, redirect) {
	return async function auth(req, res, next) {
		if (req.user) return next();

		const apikey = req.get("x-api-key") || req.body?.apikey || req.query?.apikey;
		if (apikey) {
			const user = await query.apiKey.findUserByKey(apikey) || await query.user.find({ apikey });
			if (user) {
				req.user = {
					...user,
					admin: utils.isAdmin(user),
					pro: utils.hasProAccess(user),
				};
				res.locals.isAdmin = req.user.admin;
				return next();
			}
		}

		const session = await betterAuth.getSession(req);
		const user = await betterAuth.ensureAppUser(session?.user, session?.session);

		if (user) {
			req.user = {
				...user,
				admin: utils.isAdmin(user),
				pro: utils.hasProAccess(user),
			};
			res.locals.isAdmin = req.user.admin;
			return next();
		}

		// Not authenticated
		if (isStrict && req.isHTML && redirect) {
			if (redirect === "page") {
				const destination = ["/links", "/settings", "/admin"].includes(req.path) ? "?returnTo=" + req.path : "";
				return res.redirect("/login" + destination);
			}
			if (redirect === "header") {
				res.setHeader("HX-Redirect", "/logout");
				res.send("NOT_AUTHENTICATED");
				return;
			}
		}

		if (isStrict) {
			return res.status(401).send({ error: "Unauthorized." });
		}
		return next();
	}
}

const jwt = authenticate(true, "header");
const jwtPage = authenticate(true, "page");
const jwtLoose = authenticate(false, "header");
const jwtLoosePage = authenticate(false, "page");
const apikey = authenticate(false, null);

function admin(req, res, next) {
  if (utils.isAdmin(req.user)) return next();
  return res.status(401).send({ error: "Unauthorized" });
}

function setBetterAuthHeaders(res, headers) {
  if (!headers) return;

  if (typeof headers.getSetCookie === "function") {
    const cookies = headers.getSetCookie();
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    return;
  }

  const cookie = headers.get("set-cookie");
  if (cookie) res.setHeader("Set-Cookie", cookie);
}

async function logout(req, res) {
  const auth = await betterAuth.getAuth();
  const { fromNodeHeaders } = await import("better-auth/node");

  try {
    const { headers } = await auth.api.signOut({
      returnHeaders: true,
      headers: fromNodeHeaders(req.headers),
    });
    setBetterAuthHeaders(res, headers);
  } catch {}

  utils.deleteCurrentToken(res);
  res.redirect("/");
}

async function generateApiKey(req, res) {
	if (utils.isInProGracePeriod(req.user)) {
		const error = "Existing API keys remain active during the grace period. Activate Pro to add more.";
		if (!req.isHTML) throw new CustomError(error, 403);
		return res.render("partials/settings/apikey", apiKeyRenderData(req.user, await query.apiKey.getByUser(req.user.id), 0, { error }));
	}
  const apiKeyLimit = utils.getApiKeyLimit(req.user);
  const apiKeyCount = await query.apiKey.countByUser(req.user.id);
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";

  if (!description) {
    const apiKeys = await query.apiKey.getByUser(req.user.id);
    const error = "API key description is required.";
    if (req.isHTML) {
      res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
        error,
      }));
      return;
    }

    res.status(400).json({ error });
    return;
  }

  if (description.length > 128) {
    const apiKeys = await query.apiKey.getByUser(req.user.id);
    const error = "API key description must be 128 characters or fewer.";
    if (req.isHTML) {
      res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
        error,
      }));
      return;
    }

    res.status(400).json({ error });
    return;
  }

  if (apiKeyCount >= apiKeyLimit) {
    const apiKeys = await query.apiKey.getByUser(req.user.id);
    const error = `Your account can have ${apiKeyLimit} API key${apiKeyLimit === 1 ? "" : "s"}.`;
    if (req.isHTML) {
      res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
        api_key_can_create: false,
        error,
      }));
      return;
    }

    res.status(403).json({ error });
    return;
  }

  const key = generateApiKeySecret();
  const apiKey = await query.apiKey.create(req.user.id, key, description);
  const apiKeys = await query.apiKey.getByUser(req.user.id);

  if (!apiKey) {
    throw new CustomError("Couldn't generate API key. Please try again later.");
  }

  if (env.REDIS_ENABLED) {
    redis.remove.user(req.user);
  }

  if (req.isHTML) {
    res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
      new_api_key: apiKey.key,
      new_api_key_description: apiKey.description,
    }));
    return;
  }

  return res.status(201).send({ apikey: apiKey.key });
}

async function regenerateApiKey(req, res) {
  const key = generateApiKeySecret();
  const apiKey = await query.apiKey.rotate(req.user.id, req.params.id, key);
  const apiKeys = await query.apiKey.getByUser(req.user.id);
  const apiKeyLimit = utils.getApiKeyLimit(req.user);

  if (!apiKey) {
    const error = "Could not regenerate this API key.";
    if (req.isHTML) {
      res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
        error,
      }));
      return;
    }

    res.status(404).json({ error });
    return;
  }

  if (env.REDIS_ENABLED) {
    redis.remove.user(req.user);
  }

  if (req.isHTML) {
    res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
      new_api_key: apiKey.key,
      new_api_key_description: apiKey.description,
    }));
    return;
  }

  res.status(200).json({ apikey: apiKey.key });
}

async function deleteApiKey(req, res) {
  const deleted = await query.apiKey.remove(req.user.id, req.params.id);
  const apiKeys = await query.apiKey.getByUser(req.user.id);
  const apiKeyLimit = utils.getApiKeyLimit(req.user);

  if (!deleted) {
    const error = "Could not delete this API key.";
    if (req.isHTML) {
      res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit, {
        error,
      }));
      return;
    }

    res.status(404).json({ error });
    return;
  }

  if (env.REDIS_ENABLED) {
    redis.remove.user(req.user);
  }

  if (req.isHTML) {
    res.render("partials/settings/apikey", apiKeyRenderData(req.user, apiKeys, apiKeyLimit));
    return;
  }

  res.status(200).json({ ok: true });
}

function featureAccess(features, redirect) {
  return function(req, res, next) {
    // Handle both array and individual arguments
    const featureArray = Array.isArray(features) ? features : [features];

    for (let i = 0; i < featureArray.length; ++i) {
      if (!featureArray[i]) {
        if (redirect) {
          return res.redirect("/");
        } else {
          throw new CustomError("Request is not allowed.", 400);
        }
      }
    }
    next();
  }
}

function featureAccessPage(features) {
  return featureAccess(features, true);
}

function proFeature(feature) {
  return function(req, res, next) {
    if (utils.hasProFeature(req.user, feature)) {
      return next();
    }

    const labels = {
      custom_domains: "Custom domains",
      custom_addresses: "Custom addresses",
      favorites: "Favorites",
      password_protection: "Password protection",
      stats: "Statistics"
    };
    const error = `${labels[feature] || "This feature"} is available with Pro.`;
    if (req.isHTML) {
      res.status(403);
      if (req.viewTemplate) {
        return res.render(req.viewTemplate, { error });
      }
      return res.send(error);
    }

    return res.status(403).send({ error });
  }
}

module.exports = {
  admin,
  apikey,
  generateApiKey,
  deleteApiKey,
  regenerateApiKey,
  jwt,
  jwtLoose,
  jwtLoosePage,
  jwtPage,
  logout,
  featureAccess,
  featureAccessPage,
  generateApiKeySecret,
  proFeature,
}
