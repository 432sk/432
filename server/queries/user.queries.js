const { filterUser } = require("./admin.queries");
const { addMinutes } = require("date-fns");
const { randomUUID } = require("node:crypto");

const { ROLES } = require("../consts");
const utils = require("../utils");
const redis = require("../redis");
const knex = require("../knex");
const checkout = require("./checkout.queries");
const env = require("../env");

async function find(match) {
  if ((match.id || match.apikey) && env.REDIS_ENABLED) {
    const key = redis.key.user(match.id || match.apikey);
    const cachedUser = await redis.client.get(key);
    if (cachedUser) return JSON.parse(cachedUser);
  }

  const query = knex("users");
  Object.entries(match).forEach(([key, value]) => {
    query.andWhere(key, ...(Array.isArray(value) ? value : [value]));
  });

  const user = await query.first();

  if (user && env.REDIS_ENABLED) {
    if (match.id) {
      const idKey = redis.key.user(user.id);
      redis.client.set(idKey, JSON.stringify(user), "EX", 60 * 15);
    }

    if (match.apikey) {
      const apikeyKey = redis.key.user(user.apikey);
      redis.client.set(apikeyKey, JSON.stringify(user), "EX", 60 * 15);
    }
  }

  return user;
}

async function add(params, user) {
  const data = {
    email: params.email,
    password: params.password,
    ...(params.role && { role: params.role }),
    ...(params.verified !== undefined && { verified: params.verified }),
    verification_token: randomUUID(),
    verification_expires: utils.dateToUTC(addMinutes(new Date(), 60))
  };

  if (user) {
    await knex("users")
      .where("id", user.id)
      .update({ ...data, updated_at: utils.dateToUTC(new Date()) });
  } else {
    await knex("users").insert(data);
  }

  if (env.REDIS_ENABLED) {
    redis.remove.user(user);
  }

  return {
    ...user,
    ...data
  };
}

async function update(match, update, methods) {
	if (Object.prototype.hasOwnProperty.call(update, "pro_expires_at")) {
		update = { ...update, pro_expiration_notified_at: null, pro_grace_notified_at: null, pro_grace_payment_pending: false };
	}
  const { user, updated_user } = await knex.transaction(async function(trx) {
    const query = trx("users");
    Object.entries(match).forEach(([key, value]) => {
      query.andWhere(key, ...(Array.isArray(value) ? value : [value]));
    });

    const user = await query.select("id").first();
    if (!user) return {};

    const updateQuery = trx("users").where("id", user.id);
    if (methods?.increments) {
      methods.increments.forEach(columnName => {
        updateQuery.increment(columnName);
      });
    }

    await updateQuery.update({ ...update, updated_at: utils.dateToUTC(new Date()) });
    const updated_user = await trx("users").where("id", user.id).first();

    return { user, updated_user };
  });

  if (env.REDIS_ENABLED && user) {
    redis.remove.user(user);
    redis.remove.user(updated_user);
  }

  return updated_user;
}

async function extendProFromCorePortPayment(params) {
  let result;

  try {
    result = await knex.transaction(async trx => {
      const existingPayment = await trx("coreport_payments")
        .where("transaction_id", params.transactionId)
        .first();

      if (existingPayment) return { duplicate: true, proExpiresAt: null };

			const user = await trx("users").where("id", params.userId).forUpdate().first();
			if (!user) return { notFound: true };
			if (params.checkoutId && !await checkout.confirm(trx, params.checkoutId, params.transactionId)) {
				return { duplicate: true, proExpiresAt: null };
			}

      const now = new Date();
      const currentExpiry = user.pro_expires_at ? utils.parseDatetime(user.pro_expires_at) : null;
			const periodStart = currentExpiry && (currentExpiry > now || utils.isInProGracePeriod(user, now)) ? currentExpiry : now;
      const proExpiresAt = new Date(periodStart.getTime() + params.extensionMilliseconds);
			const stillInGrace = utils.isInProGracePeriod({ ...user, pro_status: "pro", pro_expires_at: proExpiresAt }, now);

      await trx("coreport_payments").insert({
        transaction_id: params.transactionId
      });

      await trx("users").where("id", user.id).update({
        pro_status: "pro",
        pro_started_at: user.pro_started_at || now,
        pro_expires_at: utils.dateToUTC(proExpiresAt),
        pro_expiration_notified_at: null, pro_grace_notified_at: null,
				pro_grace_payment_pending: stillInGrace,
        updated_at: utils.dateToUTC(now)
      });

      return {
        user,
        updatedUser: {
          ...user,
          pro_status: "pro",
          pro_started_at: user.pro_started_at || now,
          pro_expires_at: proExpiresAt
        },
			stillInGrace,
        duplicate: false,
        proExpiresAt
      };
    });
  } catch (error) {
    if (!["23505", "SQLITE_CONSTRAINT_PRIMARYKEY", "ER_DUP_ENTRY"].includes(error.code)) throw error;

    const payment = await knex("coreport_payments")
      .where("transaction_id", params.transactionId)
      .first();
    if (!payment) throw error;

    result = {
      duplicate: true,
      proExpiresAt: null
    };
  }

  if (env.REDIS_ENABLED && result?.user) {
    redis.remove.user(result.user);
    redis.remove.user(result.updatedUser);
  }

  return result;
}

async function deactivateExpiredPro(now = new Date()) {
	const cutoff = new Date(now.getTime() - env.PRO_GRACE_PERIOD_DAYS * 86400000);
	const expiredUsers = await knex("users").whereIn("pro_status", ["pro", "pro_plus"])
		.whereNot("role", ROLES.ADMIN).whereNotNull("pro_expires_at")
		.where("pro_expires_at", "<=", utils.dateToUTC(cutoff));
	let count = 0;
	for (const user of expiredUsers) {
		const changedLinks = await knex.transaction(async trx => {
			const updated = await trx("users").where({ id: user.id, pro_expires_at: user.pro_expires_at, pro_status: user.pro_status })
				.update({ pro_status: "free", updated_at: utils.dateToUTC(now) });
			if (!updated) return null;
			const links = await trx("links").where({ user_id: user.id });
			await trx("links").where({ user_id: user.id }).whereNotNull("password").whereNot("password", "").delete();
			const expiry = new Date(utils.parseDatetime(user.pro_expires_at).getTime() + env.FREE_LINK_EXPIRATION_DAYS * 86400000);
			await trx("links").where({ user_id: user.id }).whereNull("expire_in").update({ expire_in: utils.dateToUTC(expiry) });
			const keys = await trx("api_keys").where({ user_id: user.id }).orderBy("created_at", "asc").orderBy("id", "asc");
			// Keep the oldest key and align the legacy authentication fallback with it.
			if (keys.length) await trx("users").where({ id: user.id }).update({ apikey: keys[0].key });
			const remove = keys.slice(1);
			if (remove.length) await trx("api_keys").whereIn("id", remove.map(key => key.id)).delete();
			return links;
		});
		if (!changedLinks) continue;
		count++;
		if (env.REDIS_ENABLED) {
			await redis.remove.user(user);
			await Promise.all(changedLinks.map(link => redis.remove.link(link)));
		}
	}
	return count;
}

async function findProGraceNotices(now = new Date()) {
	const cutoff = new Date(now.getTime() - env.PRO_GRACE_PERIOD_DAYS * 86400000);
	return knex("users").select("id", "email", "pro_expires_at", "pro_grace_payment_pending")
		.whereIn("pro_status", ["pro", "pro_plus"]).whereNot("role", ROLES.ADMIN)
		.whereNull("pro_grace_notified_at")
		.where("pro_expires_at", "<=", utils.dateToUTC(now))
		.where("pro_expires_at", ">", utils.dateToUTC(cutoff));
}

async function markProGraceNotified(user) {
	return knex("users").where({ id: user.id, pro_expires_at: user.pro_expires_at })
		.update({ pro_grace_notified_at: utils.dateToUTC(new Date()), pro_grace_payment_pending: false });
}

async function findProExpirationNotices(now = new Date(), noticeDays = 7) {
	const cutoff = new Date(now.getTime() + noticeDays * 24 * 60 * 60 * 1_000);
	return knex("users")
		.select("id", "email", "pro_expires_at")
		.whereNot("pro_status", "free")
		.whereNotNull("pro_expires_at")
		.whereNull("pro_expiration_notified_at")
		.where("pro_expires_at", ">", utils.dateToUTC(now))
		.where("pro_expires_at", "<=", utils.dateToUTC(cutoff));
}

async function markProExpirationNotified(userId, expiration, notifiedAt = new Date()) {
	return knex("users")
		.where({ id: userId })
		.where("pro_expires_at", utils.dateToUTC(new Date(expiration)))
		.whereNull("pro_expiration_notified_at")
		.update({ pro_expiration_notified_at: utils.dateToUTC(notifiedAt) });
}

async function remove(user) {
  const deletedUser = await knex("users").where("id", user.id).delete();

  if (env.REDIS_ENABLED) {
    redis.remove.user(user);
  }

  return !!deletedUser;
}

const selectable_admin = [
  "users.id",
  "users.email",
  "users.verified",
  "users.role",
  "users.banned",
  "users.banned_by_id",
  "users.pro_status",
  "users.pro_expires_at",
  "users.created_at",
  "users.updated_at"
];

function normalizeMatch(match) {
  const newMatch = { ...match }

  if (newMatch.banned !== undefined) {
    newMatch["users.banned"] = newMatch.banned;
    delete newMatch.banned;
  }

  return newMatch;
}

async function getAdmin(match, params) {
  const adminEmails = utils.getAdminEmails();
  const query = knex("users")
    .select(...selectable_admin)
    .select("l.links_count")
    .select("d.domains")
    .fromRaw("users")
    .where(normalizeMatch(match))
    .offset(params.skip)
    .limit(params.limit)
    .orderBy("users.id", "desc")
    .groupBy(1)
    .groupBy("l.links_count")
    .groupBy("d.domains");

	filterUser(query, params?.search, "users.id");

  if (params?.role) {
    const adminEmails = utils.getAdminEmails();
    if (params.role === ROLES.ADMIN) {
      query.andWhere(builder => {
        builder
          .where("users.role", ROLES.ADMIN)
          .orWhereIn("users.email", adminEmails.length ? adminEmails : [""]);
      });
    } else if (params.role === ROLES.USER) {
      query
        .whereNot("users.role", ROLES.ADMIN)
        .whereNotIn("users.email", adminEmails.length ? adminEmails : [""]);
    } else {
      query.andWhere("users.role", params.role);
    }
  }

  if (params?.domains !== undefined) {
    query.andWhere("d.domains", params?.domains ? "is not" : "is", null);
  }

  if (params?.links !== undefined) {
    query.andWhere("links_count", params?.links ? "is not" : "is", null);
  }

  if (params?.pro !== undefined) {
    const now = utils.dateToUTC(new Date());
    if (params.pro) {
      query.andWhere(builder => {
        builder
          .where("users.role", ROLES.ADMIN)
          .orWhereIn("users.email", adminEmails.length ? adminEmails : [""])
          .orWhere(pro => {
            pro
              .whereIn("users.pro_status", ["pro", "pro_plus"])
              .where(expiry => {
                expiry
                  .whereNull("users.pro_expires_at")
                  .orWhere("users.pro_expires_at", ">=", now);
              });
          });
      });
    } else {
      query
        .whereNot("users.role", ROLES.ADMIN)
        .whereNotIn("users.email", adminEmails.length ? adminEmails : [""])
        .andWhere(builder => {
          builder
            .whereNotIn("users.pro_status", ["pro", "pro_plus"])
            .orWhereNull("users.pro_status")
            .orWhere(expired => {
              expired
                .whereNotNull("users.pro_expires_at")
                .where("users.pro_expires_at", "<", now);
            });
        });
    }
  }

  query.leftJoin(
    knex("domains")
    .select("user_id", knex.isMySQL
      ? knex.raw("group_concat(address SEPARATOR ', ') AS domains")
      : knex.raw("string_agg(address, ', ') AS domains")
    )
    .groupBy("user_id").as("d"),
    "users.id",
    "d.user_id"
  )
  query.leftJoin(
    knex("links").select("user_id").count("* as links_count").groupBy("user_id").as("l"),
    "users.id",
    "l.user_id"
  );

  return query;
}

async function totalAdmin(match, params) {
  const adminEmails = utils.getAdminEmails();
  const query = knex("users")
    .count("* as count")
    .fromRaw("users")
    .where(normalizeMatch(match));

	filterUser(query, params?.search, "users.id");

  if (params?.role) {
    const adminEmails = utils.getAdminEmails();
    if (params.role === ROLES.ADMIN) {
      query.andWhere(builder => {
        builder
          .where("users.role", ROLES.ADMIN)
          .orWhereIn("users.email", adminEmails.length ? adminEmails : [""]);
      });
    } else if (params.role === ROLES.USER) {
      query
        .whereNot("users.role", ROLES.ADMIN)
        .whereNotIn("users.email", adminEmails.length ? adminEmails : [""]);
    } else {
      query.andWhere("users.role", params.role);
    }
  }

  if (params?.domains !== undefined) {
    query.andWhere("domains", params?.domains ? "is not" : "is", null);
    query.leftJoin(
      knex("domains")
        .select("user_id", knex.isMySQL
          ? knex.raw("group_concat(address SEPARATOR ', ') AS domains")
          : knex.raw("string_agg(address, ', ') AS domains")
        )
        .groupBy("user_id").as("d"),
      "users.id",
      "d.user_id"
    );
  }

  if (params?.links !== undefined) {
    query.andWhere("links", params?.links ? "is not" : "is", null);
    query.leftJoin(
      knex("links").select("user_id").count("* as links").groupBy("user_id").as("l"),
      "users.id",
      "l.user_id"
    );
  }

  if (params?.pro !== undefined) {
    const now = utils.dateToUTC(new Date());
    if (params.pro) {
      query.andWhere(builder => {
        builder
          .where("users.role", ROLES.ADMIN)
          .orWhereIn("users.email", adminEmails.length ? adminEmails : [""])
          .orWhere(pro => {
            pro
              .whereIn("users.pro_status", ["pro", "pro_plus"])
              .where(expiry => {
                expiry
                  .whereNull("users.pro_expires_at")
                  .orWhere("users.pro_expires_at", ">=", now);
              });
          });
      });
    } else {
      query
        .whereNot("users.role", ROLES.ADMIN)
        .whereNotIn("users.email", adminEmails.length ? adminEmails : [""])
        .andWhere(builder => {
          builder
            .whereNotIn("users.pro_status", ["pro", "pro_plus"])
            .orWhereNull("users.pro_status")
            .orWhere(expired => {
              expired
                .whereNotNull("users.pro_expires_at")
                .where("users.pro_expires_at", "<", now);
            });
        });
    }
  }

  const [{ count }] = await query;

  return typeof count === "number" ? count : parseInt(count);
}

async function create(params) {
  let [user] = await knex("users").insert({
    email: params.email,
    password: params.password,
    role: params.role ?? ROLES.USER,
    verified: params.verified ?? false,
    banned: params.banned ?? false,
    pro_status: params.pro_status ?? "free",
    pro_expires_at: params.pro_expires_at ?? null,
    pro_features: params.pro_features ?? null,
    stripe_customer_id: params.stripe_customer_id ?? null,
    stripe_subscription_id: params.stripe_subscription_id ?? null,
  }, "*");

  // mysql doesn't return the whole user, but rather the id number only
  // so we need to fetch the user ourselves
  if (typeof user === "number") {
    user = await knex("users").where("id", user).first();
  }

  return user;
}

// check if there exists a user
async function findAny() {
  if (env.REDIS_ENABLED) {
    const anyuser = await redis.client.get("any-user");
    if (anyuser) return true;
  }

  const anyuser = await knex("users").select("id").first();

  if (env.REDIS_ENABLED && anyuser) {
    redis.client.set("any-user", JSON.stringify(anyuser), "EX", 60 * 5);
  }

  return !!anyuser;
}

module.exports = {
  add,
  create,
  deactivateExpiredPro,
  find,
  findAny,
	findProGraceNotices,
	markProGraceNotified,
  findProExpirationNotices,
  extendProFromCorePortPayment,
  getAdmin,
  markProExpirationNotified,
  remove,
  totalAdmin,
  update,
}
