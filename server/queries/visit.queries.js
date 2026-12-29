const { isAfter, subDays, subHours, set, format } = require("date-fns");

const utils = require("../utils");
const redis = require("../redis");
const knex = require("../knex");
const env = require("../env");

const UTM_FIELDS = {
	campaign: ["utm_campaigns", "utmCampaign"],
	source: ["utm_sources", "utmSource"],
	medium: ["utm_mediums", "utmMedium"],
	content: ["utm_contents", "utmContent"],
	term: ["utm_terms", "utmTerm"]
};

function parseJsonMap(value) {
	if (!value) return {};
	return typeof value === "string" ? JSON.parse(value) : value;
}

function incrementMap(map, value, count = 1) {
	if (!value) return map;
	return {
		...map,
		[value]: (map[value] || 0) + count
	};
}

async function add(params) {
  const data = {
    ...params,
    country: params.country.toLowerCase(),
    referrer: params.referrer.toLowerCase()
  };

  const nowUTC = new Date().toISOString();
  const truncatedNow = nowUTC.substring(0, 10) + " " + nowUTC.substring(11, 14) + "00:00";
  const sourceColumn = data.source === "qr" ? "qr_total" : "normal_total";

  return knex.transaction(async (trx) => {
    // Create a subquery first that truncates the
    const subquery = trx("visits")
      .select("visits.*")
      .select({
        created_at_hours: utils.knexUtils(trx).truncatedTimestamp("created_at", "hour")
      })
      .where({ link_id: data.link_id })
      .as("subquery");

    const visit = await trx
      .select("*")
      .from(subquery)
      .where("created_at_hours", "=", truncatedNow)
      .forUpdate()
      .first();

    if (visit) {
      const countries = typeof visit.countries === "string" ? JSON.parse(visit.countries) : visit.countries;
      const referrers = typeof visit.referrers === "string" ? JSON.parse(visit.referrers) : visit.referrers;
		const utmUpdates = Object.entries(UTM_FIELDS).reduce((updates, [parameter, [column]]) => {
			const value = data.utm?.[parameter];
			if (!value) return updates;
			updates[column] = JSON.stringify(incrementMap(parseJsonMap(visit[column]), value));
			return updates;
		}, {});
      await trx("visits")
        .where({ id: visit.id })
        .increment(`br_${data.browser}`, 1)
        .increment(`os_${data.os}`, 1)
        .increment("total", 1)
        .increment(sourceColumn, 1)
        .update({
          updated_at: utils.dateToUTC(new Date()),
          countries: JSON.stringify({
            ...countries,
            [data.country]: (countries[data.country] ?? 0) + 1
          }),
          referrers: JSON.stringify({
            ...referrers,
             [data.referrer]: (referrers[data.referrer] ?? 0) + 1
          }),
			...utmUpdates
        });
    } else {
      // This must also happen in the transaction to avoid concurrency
      await trx("visits").insert({
        [`br_${data.browser}`]: 1,
        countries: { [data.country]: 1 },
        referrers: { [data.referrer]: 1 },
        [`os_${data.os}`]: 1,
        total: 1,
        normal_total: data.source === "qr" ? 0 : 1,
        qr_total: data.source === "qr" ? 1 : 0,
        link_id: data.link_id,
        user_id: data.user_id,
		...Object.entries(UTM_FIELDS).reduce((values, [parameter, [column]]) => ({
			...values,
			[column]: data.utm?.[parameter] ? { [data.utm[parameter]]: 1 } : {}
		}), {})
      });
    }

    return visit;
  });
}

async function find(match, total) {
  if (match.link_id && env.REDIS_ENABLED) {
    const key = redis.key.stats(match.link_id);
    const cached = await redis.client.get(key);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed?.lastDay?.payments && parsed?.lastMonth?.payments?.length === 5) return parsed;
    }
  }

  const stats = {
    lastDay: {
      stats: utils.getInitStats(),
      views: new Array(24).fill(0),
      normalViews: new Array(24).fill(0),
      qrViews: new Array(24).fill(0),
      payments: new Array(24).fill(0),
      earnings: new Array(24).fill(0),
      paymentTotal: 0,
      earningsTotal: 0,
      normalTotal: 0,
      qrTotal: 0,
      total: 0
    },
    lastWeek: {
      stats: utils.getInitStats(),
      views: new Array(7).fill(0),
      normalViews: new Array(7).fill(0),
      qrViews: new Array(7).fill(0),
      payments: new Array(7).fill(0),
      earnings: new Array(7).fill(0),
      paymentTotal: 0,
      earningsTotal: 0,
      normalTotal: 0,
      qrTotal: 0,
      total: 0
    },
    lastMonth: {
      stats: utils.getInitStats(),
      views: new Array(30).fill(0),
      normalViews: new Array(30).fill(0),
      qrViews: new Array(30).fill(0),
      payments: new Array(5).fill(0),
      earnings: new Array(5).fill(0),
      paymentTotal: 0,
      earningsTotal: 0,
      normalTotal: 0,
      qrTotal: 0,
      total: 0
    },
    lastYear: {
      stats: utils.getInitStats(),
      views: new Array(12).fill(0),
      normalViews: new Array(12).fill(0),
      qrViews: new Array(12).fill(0),
      payments: new Array(12).fill(0),
      earnings: new Array(12).fill(0),
      paymentTotal: 0,
      earningsTotal: 0,
      normalTotal: 0,
      qrTotal: 0,
      total: 0
    }
  };

  const visitsStream = knex("visits").where(match).stream();
  const now = new Date();
  const allTime = {
    total: 0,
    normalTotal: 0,
    qrTotal: 0,
    paymentTotal: 0,
    earningsTotal: 0
  };

  const periods = utils.getStatsPeriods(now);

  for await (const visit of visitsStream) {
    allTime.total += visit.total;
    allTime.normalTotal += visit.normal_total ?? visit.total;
    allTime.qrTotal += visit.qr_total ?? 0;

    periods.forEach(([type, fromDate]) => {
      const isIncluded = isAfter(utils.parseDatetime(visit.created_at), fromDate);
      if (!isIncluded) return;
      const diffFunction = utils.getDifferenceFunction(type);
      const diff = diffFunction(now, utils.parseDatetime(visit.created_at));
      const index = stats[type].views.length - diff - 1;
      const view = stats[type].views[index];
      const period = stats[type].stats;
      const countries = typeof visit.countries === "string" ? JSON.parse(visit.countries) : visit.countries;
      const referrers = typeof visit.referrers === "string" ? JSON.parse(visit.referrers) : visit.referrers;
		const utmStats = Object.entries(UTM_FIELDS).reduce((values, [, [column, statsKey]]) => ({
			...values,
			[statsKey]: Object.entries(parseJsonMap(visit[column])).reduce(
				(map, [value, count]) => incrementMap(map, value, count),
				period[statsKey]
			)
		}), {});
      stats[type].stats = {
        browser: {
          chrome: period.browser.chrome + visit.br_chrome,
          edge: period.browser.edge + visit.br_edge,
          firefox: period.browser.firefox + visit.br_firefox,
          ie: period.browser.ie + visit.br_ie,
          opera: period.browser.opera + visit.br_opera,
          other: period.browser.other + visit.br_other,
          safari: period.browser.safari + visit.br_safari
        },
        os: {
          android: period.os.android + visit.os_android,
          ios: period.os.ios + visit.os_ios,
          linux: period.os.linux + visit.os_linux,
          macos: period.os.macos + visit.os_macos,
          other: period.os.other + visit.os_other,
          windows: period.os.windows + visit.os_windows
        },
        country: {
          ...period.country,
          ...Object.entries(countries).reduce(
            (obj, [country, count]) => ({
              ...obj,
              [country]: (period.country[country] || 0) + count
            }),
            {}
          )
        },
        referrer: {
          ...period.referrer,
          ...Object.entries(referrers).reduce(
            (obj, [referrer, count]) => ({
              ...obj,
              [referrer]: (period.referrer[referrer] || 0) + count
            }),
            {}
          )
		},
		...utmStats
      };
      stats[type].views[index] += visit.total;
      stats[type].normalViews[index] += visit.normal_total ?? visit.total;
      stats[type].qrViews[index] += visit.qr_total ?? 0;
      stats[type].total += visit.total;
      stats[type].normalTotal += visit.normal_total ?? visit.total;
      stats[type].qrTotal += visit.qr_total ?? 0;
    });
  }

  const payments = await knex("paid_link_payments")
    .where({ link_id: match.link_id })
    .select("amount", "created_at");

  payments.forEach(payment => {
    const createdAt = utils.parseDatetime(payment.created_at);
    const amount = Number(payment.amount) || 0;
    allTime.paymentTotal += 1;
    allTime.earningsTotal += amount;

    periods.forEach(([type, fromDate]) => {
      if (!isAfter(createdAt, fromDate)) return;
      const diff = type === "lastMonth"
        ? Math.floor(utils.getDifferenceFunction(type)(now, createdAt) / 7)
        : utils.getDifferenceFunction(type)(now, createdAt);
      const index = stats[type].payments.length - diff - 1;
      if (index < 0 || index >= stats[type].payments.length) return;
      stats[type].payments[index] += 1;
      stats[type].earnings[index] += amount;
      stats[type].paymentTotal += 1;
      stats[type].earningsTotal += amount;
    });
  });

  const response = {
    lastYear: {
      stats: utils.statsObjectToArray(stats.lastYear.stats),
      views: stats.lastYear.views,
      normalViews: stats.lastYear.normalViews,
      qrViews: stats.lastYear.qrViews,
      payments: stats.lastYear.payments,
      earnings: stats.lastYear.earnings,
      paymentTotal: stats.lastYear.paymentTotal,
      earningsTotal: stats.lastYear.earningsTotal,
      earningsFormatted: utils.formatCurrency(stats.lastYear.earningsTotal, "USDX"),
      normalTotal: stats.lastYear.normalTotal,
      qrTotal: stats.lastYear.qrTotal,
      total: stats.lastYear.total
    },
    lastDay: {
      stats: utils.statsObjectToArray(stats.lastDay.stats),
      views: stats.lastDay.views,
      normalViews: stats.lastDay.normalViews,
      qrViews: stats.lastDay.qrViews,
      payments: stats.lastDay.payments,
      earnings: stats.lastDay.earnings,
      paymentTotal: stats.lastDay.paymentTotal,
      earningsTotal: stats.lastDay.earningsTotal,
      earningsFormatted: utils.formatCurrency(stats.lastDay.earningsTotal, "USDX"),
      normalTotal: stats.lastDay.normalTotal,
      qrTotal: stats.lastDay.qrTotal,
      total: stats.lastDay.total
    },
    lastMonth: {
      stats: utils.statsObjectToArray(stats.lastMonth.stats),
      views: stats.lastMonth.views,
      normalViews: stats.lastMonth.normalViews,
      qrViews: stats.lastMonth.qrViews,
      payments: stats.lastMonth.payments,
      earnings: stats.lastMonth.earnings,
      paymentTotal: stats.lastMonth.paymentTotal,
      earningsTotal: stats.lastMonth.earningsTotal,
      earningsFormatted: utils.formatCurrency(stats.lastMonth.earningsTotal, "USDX"),
      normalTotal: stats.lastMonth.normalTotal,
      qrTotal: stats.lastMonth.qrTotal,
      total: stats.lastMonth.total
    },
    lastWeek: {
      stats: utils.statsObjectToArray(stats.lastWeek.stats),
      views: stats.lastWeek.views,
      normalViews: stats.lastWeek.normalViews,
      qrViews: stats.lastWeek.qrViews,
      payments: stats.lastWeek.payments,
      earnings: stats.lastWeek.earnings,
      paymentTotal: stats.lastWeek.paymentTotal,
      earningsTotal: stats.lastWeek.earningsTotal,
      earningsFormatted: utils.formatCurrency(stats.lastWeek.earningsTotal, "USDX"),
      normalTotal: stats.lastWeek.normalTotal,
      qrTotal: stats.lastWeek.qrTotal,
      total: stats.lastWeek.total
    },
    allTime: {
      ...allTime,
      earningsFormatted: utils.formatCurrency(allTime.earningsTotal, "USDX")
    },
    updatedAt: new Date()
  };

  if (match.link_id && env.REDIS_ENABLED) {
    const key = redis.key.stats(match.link_id);
    redis.client.set(key, JSON.stringify(response), "EX", 60);
  }

  return response;
};


module.exports = {
  add,
  find
};
