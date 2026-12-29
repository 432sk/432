const { RedisStore: RateLimitRedisStore } = require("rate-limit-redis");
const { ipKeyGenerator, rateLimit: expressRateLimit } = require("express-rate-limit");
const { validationResult } = require("express-validator");

const { CustomError, hasProAccess } = require("../utils");
const query = require("../queries");
const redis = require("../redis");
const env = require("../env");
const seo = require("./seo.handler");

const LINK_CREATION_RATE_LIMITS = Object.freeze({
	anonymous: Object.freeze({ limit: 1, window: 10 }),
	free: Object.freeze({ limit: 10, window: 1 }),
	pro: Object.freeze({ limit: 1000, window: 1 })
});

const LINK_CREATION_RATE_LIMIT_MESSAGE =
	"Error 429: Too Many Requests. Please wait before creating another link.";

function error(error, req, res, _next) {
  if (!(error instanceof CustomError)) {
    console.error(error);
  } else if (env.isDev) {
    console.error(error.message);
  }

  const message = error instanceof CustomError ? error.message : "An error occurred.";
  const statusCode = error.statusCode ?? 500;

  if (req.isHTML && req.viewTemplate) {
    res.locals.error = message;
    res.status(statusCode).render(req.viewTemplate);
    return;
  }

  if (req.isHTML) {
		seo.noindex(res);
		res.status(statusCode).render("error", {
      message: "An error occurred. Please try again later."
    });
    return;
  }


  return res.status(statusCode).json({ error: message });
};


function verify(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const errors = result.array();
  const error = errors[0].msg;

  res.locals.errors = {};
  errors.forEach(e => {
    const field = e.path || e.param;
    if (!field || res.locals.errors[field]) return;
    res.locals.errors[field] = e.msg;
  });

  throw new CustomError(error, 400);
}

function parseQuery(req, res, next) {
  const { admin } = req.user || {};

  if (
    typeof req.query.limit !== "undefined" &&
    typeof req.query.limit !== "string"
  ) {
    return res.status(400).json({ error: "limit query is not valid." });
  }

  if (
    typeof req.query.skip !== "undefined" &&
    typeof req.query.skip !== "string"
  ) {
    return res.status(400).json({ error: "skip query is not valid." });
  }

  if (
    typeof req.query.search !== "undefined" &&
    typeof req.query.search !== "string"
  ) {
    return res.status(400).json({ error: "search query is not valid." });
  }

  const limit = parseInt(req.query.limit) || 10;

  req.context = {
    limit: limit > 50 ? 50 : limit,
    skip: parseInt(req.query.skip) || 0,
  };

  next();
};

function rateLimit(params) {
  if (!env.ENABLE_RATE_LIMIT && !params.always) {
    const middleware = function(req, res, next) {
      return next();
    };
    middleware.isRateLimitMiddleware = true;
    return middleware;
  }

  let store = undefined;
  if (env.REDIS_ENABLED) {
    store = new RateLimitRedisStore({
      sendCommand: (...args) => redis.client.call(...args),
    })
  }

  const middleware = expressRateLimit({
    windowMs: params.window * 1000,
    validate: { trustProxy: false },
    skip: params.skip,
    skipSuccessfulRequests: !!params.skipSuccess,
    skipFailedRequests: !!params.skipFailed,
    ...(params.message && { message: params.message }),
    ...(store && { store }),
    limit: function (req, res) {
      if (typeof params.limit === "function") {
        return params.limit(req, res);
      }
      if (params.user && req.user) {
        return params.user;
      }
      return params.limit;
    },
    keyGenerator: function(req, res) {
      const key = params.keyGenerator
        ? params.keyGenerator(req, res)
        : ipKeyGenerator(req.ip);
      return "rl:" + req.method + req.baseUrl + req.path + ":" + key;
    },
    requestWasSuccessful: function(req, res) {
      return !res.locals.error && res.statusCode < 400;
    },
    handler: function (req, res, next, options) {
      throw new CustomError(options.message, options.statusCode);
    },
  });
  middleware.isRateLimitMiddleware = true;
  return middleware;
}

function getLinkCreationLimit(req) {
	if (!req.user) return LINK_CREATION_RATE_LIMITS.anonymous.limit;
	return hasProAccess(req.user)
		? LINK_CREATION_RATE_LIMITS.pro.limit
		: LINK_CREATION_RATE_LIMITS.free.limit;
}

function getLinkCreationRateLimitKey(req) {
	return req.user ? `user:${req.user.id}` : `ip:${ipKeyGenerator(req.ip)}`;
}

// redirect to create admin page if the 432 instance is ran for the first time
async function adminSetup(req, res, next) {
  const isThereAUser = req.user || (await query.user.findAny());
  if (isThereAUser) {
    next();
    return;
  }

  res.redirect("/create-admin");
}

module.exports = {
	LINK_CREATION_RATE_LIMIT_MESSAGE,
	LINK_CREATION_RATE_LIMITS,
  adminSetup,
  error,
	getLinkCreationLimit,
	getLinkCreationRateLimitKey,
  parseQuery,
  rateLimit,
  verify,
}
