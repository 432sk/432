const nodemailer = require("nodemailer");

const { CustomError, parseDatetime } = require("../utils");
const env = require("../env");

const mailConfig = {
  host: env.MAIL_HOST,
  port: env.MAIL_PORT,
  secure: env.MAIL_SECURE,
  auth: env.MAIL_USER
    ? {
        user: env.MAIL_USER,
        pass: env.MAIL_PASSWORD
      }
    : undefined
};

const transporter = nodemailer.createTransport(mailConfig);
const refundTransporter = nodemailer.createTransport({
  ...mailConfig,
  ...(env.REFUND_EMAIL_SERVICE && { service: env.REFUND_EMAIL_SERVICE })
});

function escapeHtml(value) {
	return String(value)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#039;");
}

function getPublicOrigin() {
	const configured = env.APP_ORIGIN || env.BETTER_AUTH_URL;
	if (configured) return configured.replace(/\/$/, "");
	return `https://${env.DEFAULT_DOMAIN}`;
}

function formatExpirationDate(date) {
	return new Intl.DateTimeFormat("en", {
		year: "numeric",
		month: "long",
		day: "numeric",
		timeZone: "UTC"
	}).format(date);
}

async function sendCloudflareEmail(message, fetchImpl = fetch, config = env) {
	if (!config.CLOUDFLARE_EMAIL_ENABLED) {
		throw new Error("Cloudflare email delivery is not enabled.");
	}
	if (!config.CLOUDFLARE_EMAIL_ACCOUNT_ID || !config.CLOUDFLARE_EMAIL_API_TOKEN) {
		throw new Error("Cloudflare email account ID and API token are required.");
	}

	const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.CLOUDFLARE_EMAIL_ACCOUNT_ID)}/email/sending/send`;
	let response;
	for (let attempt = 0; attempt < 3; attempt += 1) {
		response = await fetchImpl(endpoint, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${config.CLOUDFLARE_EMAIL_API_TOKEN}`,
				"Content-Type": "application/json"
			},
			body: JSON.stringify(message)
		});
		if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 2) break;
		await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt));
	}

	let payload;
	try {
		payload = await response.json();
	} catch {
		payload = null;
	}
	if (!response.ok || !payload?.success) {
		const detail = payload?.errors?.map(error => error.message).filter(Boolean).join(", ");
		throw new Error(`Cloudflare email delivery failed (${response.status})${detail ? `: ${detail}` : "."}`);
	}
	if (payload.result?.permanent_bounces?.length) {
		throw new Error("Cloudflare permanently rejected the recipient address.");
	}
	return payload.result;
}

async function sendProExpirationEmail(user, fetchImpl) {
	const expiration = parseDatetime(user.pro_expires_at);
	if (Number.isNaN(expiration.getTime())) throw new Error("A valid Pro expiration date is required.");
	const expirationLabel = formatExpirationDate(expiration);
	const proUrl = `${getPublicOrigin()}/pro`;
	const siteName = env.SITE_NAME;
	const text = [
		`Your ${siteName} Pro subscription expires on ${expirationLabel}.`,
		"",
		"Renew before then to keep Pro features such as custom expiration, custom domains, and paid links.",
		"",
		`Manage your subscription: ${proUrl}`
	].join("\n");
	const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#171717;line-height:1.5"><h1 style="font-size:22px">Your Pro subscription expires soon</h1><p>Your ${escapeHtml(siteName)} Pro subscription expires on <strong>${escapeHtml(expirationLabel)}</strong>.</p><p>Renew before then to keep Pro features such as custom expiration, custom domains, and paid links.</p><p><a href="${escapeHtml(proUrl)}">Manage your subscription</a></p></body></html>`;

	return sendCloudflareEmail({
		to: user.email,
		from: {
			address: env.CLOUDFLARE_EMAIL_FROM,
			name: env.CLOUDFLARE_EMAIL_FROM_NAME
		},
		subject: `Your ${siteName} Pro subscription expires soon`,
		html,
		text
	}, fetchImpl);
}

async function sendProGracePaymentEmail(user, fetchImpl) {
	return sendProGraceEmail(user, fetchImpl, true);
}

async function sendProGraceEmail(user, fetchImpl, paymentReceived = false) {
	const expiration = parseDatetime(user.pro_expires_at);
	const graceEnd = formatExpirationDate(new Date(expiration.getTime() + env.PRO_GRACE_PERIOD_DAYS * 86400000));
	const linkEnd = formatExpirationDate(new Date(expiration.getTime() + env.FREE_LINK_EXPIRATION_DAYS * 86400000));
	const proUrl = `${getPublicOrigin()}/pro`;
	const downgradeAt = new Intl.DateTimeFormat("en", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(new Date(expiration.getTime() + env.PRO_GRACE_PERIOD_DAYS * 86400000)) + " UTC";
	const heading = paymentReceived ? "Payment received — your account is still in grace" : "Your Pro grace period has started";
	const paragraphs = [
		...(paymentReceived ? [`Your payment extended your paid-through date, but your account is still in the grace period. Your account will be downgraded on ${downgradeAt}.`] : []),
		`Your Pro membership expired. Your grace period ends on ${graceEnd}.`,
		"Gateways, the media player, favourites, the statistics page, pay-per-click, and FinTag kickback are paused. Your link creation rate is now the free-account rate.",
		"Existing API keys keep working during grace, but you cannot add more. After grace ends, only your oldest API key remains; all others are deleted.",
		`After grace ends, lifetime Pro links will expire on ${linkEnd}, 120 days after your paid Pro expiration date. Existing link expiration dates stay unchanged. Password-protected links will be permanently deleted after grace ends.`,
		"Payments during grace extend your existing paid-through date, not the payment date. Elapsed grace time must be covered before Pro becomes active again. A payment does not restart a full grace period: paying for one day after three days in grace leaves you two days into grace, with five days remaining.",
		"Extend Pro before grace ends to preserve your links and keys and reinstate saved Pro settings."
	];
	return sendCloudflareEmail({
		to: user.email,
		from: { address: env.CLOUDFLARE_EMAIL_FROM, name: env.CLOUDFLARE_EMAIL_FROM_NAME },
		subject: paymentReceived ? `Payment received: your ${env.SITE_NAME} account is still in grace` : `Your ${env.SITE_NAME} Pro grace period has started`,
		text: [...paragraphs, `Extend Pro: ${proUrl}`].join("\n\n"),
		html: `<!doctype html><html><body style="font-family:Arial,sans-serif;line-height:1.5"><h1>${escapeHtml(heading)}</h1>${paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join("")}<p><a style="display:inline-block;padding:12px 20px;background:#171717;color:#fff;border-radius:6px" href="${escapeHtml(proUrl)}">Extend Pro</a></p></body></html>`
	}, fetchImpl);
}

async function sendReportEmail(report) {
  if (!env.MAIL_ENABLED) {
    throw new Error("Attempting to send report email but email is not enabled.");
  };

  const mail = await transporter.sendMail({
    from: env.MAIL_FROM || env.MAIL_USER,
    to: env.REPORT_EMAIL,
    replyTo: report.sender_email,
    subject: report.subject,
    text: [
      `Abuse subject: ${report.subject}`,
      `Reported link: ${report.link}`,
      `Reporter: ${report.sender_email}`
    ].join("\n")
  });

  if (!mail.accepted.length) {
    throw new CustomError("Couldn't submit the report. Try again later.");
  }
}

async function sendRefundRequestEmail(refund) {
  if (!env.MAIL_ENABLED) {
    throw new CustomError("Refund email delivery is not configured.", 503);
  }

  const transaction = refund.transaction_id || "Not provided";
  const text = [
    "A customer has submitted a refund request.",
    "",
    `Link: ${refund.link}`,
    `Requester: ${refund.sender_email}`,
    `Transaction ID: ${transaction}`,
    "",
    "Description:",
    refund.description,
    "",
    "Please respond directly to the requester and resolve this request within 7 days."
  ].join("\n");

  const mail = await refundTransporter.sendMail({
    from: {
      name: env.REFUND_EMAIL_FROM_NAME,
      address: env.REFUND_EMAIL_FROM
    },
    to: refund.seller_email,
    replyTo: refund.sender_email,
    subject: "Refund request",
    text
  });

  if (!mail.accepted?.length) {
    throw new CustomError("The refund request could not be delivered. Please try again later.", 502);
  }
}

module.exports = {
  sendReportEmail,
  sendRefundRequestEmail,
  sendProExpirationEmail,
	sendProGraceEmail,
	sendProGracePaymentEmail,
  __cloudflareEmail: { escapeHtml, sendCloudflareEmail }
}
