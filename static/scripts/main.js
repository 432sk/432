// log htmx on dev
// htmx.logAll();

// add text/html accept header to receive html instead of json for the requests
document.body.addEventListener("htmx:configRequest", function(evt) {
  evt.detail.headers["Accept"] = "text/html,*/*";
});

// redirect to homepage
document.body.addEventListener("redirectToHomepage", function() {
  setTimeout(() => {
    window.location.replace("/");
  }, 1500);
});

// reset form if event is sent from the backend
function resetForm(id) {
  return function() {
    const form = document.getElementById(id);
    if (!form) return;
    form.reset();
  }
}
document.body.addEventListener("resetChangePasswordForm", resetForm("change-password"));
document.body.addEventListener("resetChangeEmailForm", resetForm("change-email"));

const menuToggle = document.querySelector(".menu-toggle");
const accountMenu = document.querySelector(".account-menu");

menuToggle?.addEventListener("click", () => {
	menuToggle.setAttribute("aria-expanded", menuToggle.getAttribute("aria-expanded") !== "true");
});

function dismissMenus(event) {
	if (!event.target.closest(".menu-toggle, #site-nav")) menuToggle?.setAttribute("aria-expanded", "false");
	if (accountMenu && !accountMenu.contains(event.target)) accountMenu.open = false;
}

document.addEventListener("click", dismissMenus);
document.addEventListener("focusin", dismissMenus);
document.addEventListener("keydown", event => {
	if (event.key !== "Escape") return;
	if (accountMenu?.open) {
		accountMenu.open = false;
		accountMenu.querySelector("summary").focus();
	}
	if (menuToggle?.getAttribute("aria-expanded") === "true") {
		menuToggle.setAttribute("aria-expanded", "false");
		menuToggle.focus();
	}
});

async function pasteTarget(button) {
	const input = button.form.elements.target;
	const note = button.form.querySelector(".clipboard-note");
	try {
		const link = (await navigator.clipboard.readText()).trim();
		if (link) {
			input.value = link;
			input.dispatchEvent(new Event("input", { bubbles: true }));
		} else {
			note.textContent = "Your clipboard is empty.";
		}
	} catch {
		note.textContent = "Clipboard access is unavailable. Paste your link directly into the field.";
	}
	input.focus();
}

async function copyResult(button) {
	const result = button.closest("#shorturl");
	const label = button.querySelector("span");
	try {
		await navigator.clipboard.writeText(button.dataset.url);
		button.classList.add("copied");
		label.textContent = "Copied";
		clearTimeout(button.copyTimer);
		button.copyTimer = setTimeout(() => {
			button.classList.remove("copied");
			label.textContent = "Copy link";
		}, 1800);
	} catch {
		const link = result.querySelector(".target-field a");
		link.textContent = button.dataset.url;
		window.getSelection().selectAllChildren(link);
		result.querySelector(".clipboard-note").textContent = "Copy the selected link using your device’s copy command.";
	}
}

function toggleAdvanced(button) {
	const open = button.getAttribute("aria-expanded") !== "true";
	button.setAttribute("aria-expanded", open);
	button.form.elements.show_advanced.disabled = !open;
	document.getElementById("advanced-options").classList.toggle("hidden", !open);
}

// Keep the user's options and destination intact when the server rejects a link.
document.body.addEventListener("htmx:afterRequest", event => {
	const { elt, failed, xhr } = event.detail;
	if (elt.id !== "shortener-form" || !failed) return;
	const response = new DOMParser().parseFromString(xhr.responseText || "", "text/html");
	const error = elt.querySelector("#shortener-error");
	error.textContent = response.querySelector("#shortener-error")?.textContent ||
		"Couldn’t shorten your link. Please try again.";
	error.scrollIntoView({ block: "nearest" });
});

document.addEventListener("invalid", event => {
	if (event.target.closest("#advanced-options.hidden")) toggleAdvanced(document.getElementById("advanced"));
}, true);

document.addEventListener("input", event => {
	if (event.target.id === "target") event.target.form.querySelector(".clipboard-note").textContent = "";
	if (event.target.form?.id === "shortener-form") document.getElementById("shortener-error").textContent = "";
});

function getIcanMod97(value) {
  let checksum = 0;

  for (const char of value) {
    const code = char.charCodeAt(0);
    const digits = code >= 65 && code <= 90 ? String(code - 55) : char;

    for (const digit of digits) {
      checksum = (checksum * 10 + Number(digit)) % 97;
    }
  }

  return checksum;
}

function isValidIcan(value) {
  const normalized = String(value || "").replace(/\s+/g, "").toUpperCase();
  if (!normalized) return true;
  if (!/^CB[A-Z0-9]+$/.test(normalized) || normalized.length < 6) return false;

  return getIcanMod97(normalized.slice(4) + normalized.slice(0, 4)) === 1;
}

function isValidFintagFee(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return true;
  if (!/^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)$/.test(normalized)) return false;

  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 && number <= 100;
}

function setInputValidationState(input, isValid, message) {
  const hasValue = String(input.value || "").trim().length > 0;
  input.classList.toggle("field-valid", hasValue && isValid);
  input.classList.toggle("field-invalid", hasValue && !isValid);
  input.setCustomValidity(hasValue && !isValid ? message : "");
}

function validateFintagField(input) {
  if (!input) return true;

  if (input.name === "fintag_ican_xcb") {
    const isValid = isValidIcan(input.value);
    setInputValidationState(input, isValid, "Enter a valid XCB ICAN address.");
    return isValid;
  }

  if (input.name === "fintag_defi_fee") {
    const isValid = isValidFintagFee(input.value);
    setInputValidationState(input, isValid, "Enter a number from 0 to 100 with up to two decimals.");
    return isValid;
  }

  return true;
}

function validateFintagForm(form, report) {
  const fields = Array.from(form.querySelectorAll('[name="fintag_ican_xcb"], [name="fintag_defi_fee"]'));
  const invalidField = fields.find(input => !validateFintagField(input));

  if (invalidField && report) {
    invalidField.reportValidity();
    invalidField.focus();
  }

  return !invalidField;
}

function isValidDomainAddress(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.length < 3 || normalized.length > 253) return false;
  if (normalized.includes("://") || normalized.includes("/")) return false;
  if (!normalized.includes(".")) return false;

  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(normalized);
}

function isValidHomepage(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return true;

  try {
    const url = new URL(normalized.includes("://") ? normalized : `https://${normalized}`);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function validateDomainField(input) {
  if (!input) return true;

  if (input.name === "address") {
    const isValid = isValidDomainAddress(input.value);
    setInputValidationState(input, isValid, "Enter a valid domain, for example yoursite.com.");
    return isValid;
  }

  if (input.name === "homepage") {
    const isValid = isValidHomepage(input.value);
    setInputValidationState(input, isValid, "Enter a valid homepage URL.");
    return isValid;
  }

  return true;
}

function validateFormFields(form, selector, validator, report) {
  const fields = Array.from(form.querySelectorAll(selector));
  const invalidField = fields.find(input => !validator(input));

  if (invalidField && report) {
    invalidField.reportValidity();
    invalidField.focus();
  }

  return !invalidField;
}

function initFieldValidation(root) {
  const scope = root || document;
  scope.querySelectorAll('[name="fintag_ican_xcb"], [name="fintag_defi_fee"]').forEach(input => {
    validateFintagField(input);
  });
  scope.querySelectorAll('#add-domain [name="address"], #add-domain [name="homepage"]').forEach(input => {
    validateDomainField(input);
  });
}

document.addEventListener("input", function(evt) {
  if (evt.target.matches('[name="fintag_ican_xcb"], [name="fintag_defi_fee"]')) {
    validateFintagField(evt.target);
    return;
  }

  if (evt.target.matches('#add-domain [name="address"], #add-domain [name="homepage"]')) {
    validateDomainField(evt.target);
  }
});

document.addEventListener("submit", function(evt) {
  const form = evt.target;
  let isValid = true;

  if (form.querySelector('[name="fintag_ican_xcb"], [name="fintag_defi_fee"]')) {
    isValid = validateFintagForm(form, true) && isValid;
  }

  if (form.id === "add-domain") {
    isValid = validateFormFields(form, '[name="address"], [name="homepage"]', validateDomainField, true) && isValid;
  }

  if (isValid) return;

  evt.preventDefault();
  evt.stopImmediatePropagation();
}, true);

function setCloudflareDnsMessage(status, message) {
  const element = document.getElementById("cloudflare-dns-message");
  if (!element) return;

  element.hidden = false;
  element.classList.toggle("success", status === "success");
  element.classList.toggle("error", status !== "success");
  element.textContent = message;
}

function openCloudflareDnsPopup(domainId) {
  if (!domainId) {
    setCloudflareDnsMessage("error", "Domain was not found.");
    return;
  }

  const width = 560;
  const height = 720;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    `/api/cloudflare/authorize/${encodeURIComponent(domainId)}`,
    "cloudflare-dns",
    `popup=yes,width=${width},height=${height},left=${left},top=${top}`
  );

  if (!popup) {
    setCloudflareDnsMessage("error", "Allow popups to connect Cloudflare.");
    return;
  }

  popup.focus();
}

window.addEventListener("message", function(evt) {
  if (evt.origin !== window.location.origin) return;
  if (evt.data?.source !== "432-cloudflare") return;
  setCloudflareDnsMessage(evt.data.status, evt.data.message);
});

function initApiKeyModal(root) {
  const scope = root || document;
  const modal = scope.querySelector("[data-api-key-modal]");
  if (!modal || modal.dataset.initialized) return;
  modal.dataset.initialized = "true";

  const secret = modal.querySelector("[data-api-key-secret]");
  const copyButton = modal.querySelector("[data-api-key-copy]");
  const closeButton = modal.querySelector("[data-api-key-close]");

  if (copyButton && secret) {
    copyButton.addEventListener("click", async function() {
      await navigator.clipboard.writeText(secret.textContent.trim());
      copyButton.classList.add("copied");
      copyButton.textContent = "Copied";
    });
  }

  function closeModal() {
    modal.remove();
  }

  if (closeButton) closeButton.addEventListener("click", closeModal);
  modal.addEventListener("click", function(evt) {
    if (evt.target === modal) closeModal();
  });
}

function syncApiKeyFormState(form) {
  if (!form) return;
  const submit = form.querySelector("[data-api-key-submit]");
  if (!submit || submit.title === "API key limit reached") return;

  const input = form.querySelector('[name="description"]');
  const value = String(input?.value || "").trim();
  const isValid = !!value && value.length <= 128 && input.checkValidity();
  submit.disabled = !isValid;
  submit.classList.toggle("disabled", !isValid);
}

function initApiKeyForms(root) {
  const scope = root || document;
  scope.querySelectorAll("[data-api-key-form]").forEach(form => {
    if (form.dataset.apiKeyInitialized) {
      syncApiKeyFormState(form);
      return;
    }

    form.dataset.apiKeyInitialized = "true";
    form.addEventListener("input", () => syncApiKeyFormState(form));
    form.addEventListener("change", () => syncApiKeyFormState(form));
    syncApiKeyFormState(form);
  });
}

// an htmx extension to use the specifed params in the path instead of the query or body
htmx.defineExtension("path-params", {
  onEvent: function(name, evt) {
    if (name === "htmx:configRequest") {
      evt.detail.path = evt.detail.path.replace(/{([^}]+)}/g, function(_, param) {
        var val = evt.detail.parameters[param]
        delete evt.detail.parameters[param]
        return val === undefined ? "{" + param + "}" : encodeURIComponent(val)
      })
    }
  }
})

// find closest element
function closest(selector, elm) {
  let element = elm || this;

  while (element && element.nodeType === 1) {
    if (element.matches(selector)) {
      return element;
    }

    element = element.parentNode;
  }

  return null;
};

// get url query param
function getQueryParams() {
  const search = window.location.search.replace("?", "");
  const query = {};
  search.split("&").map(q => {
    const keyvalue = q.split("=");
    query[keyvalue[0]] = keyvalue[1];
  });
  return query;
}

// trim text
function trimText(selector, length) {
  const element = document.querySelector(selector);
  if (!element) return;
  let text = element.textContent;
  if (typeof text !== "string") return;
  text = text.trim();
  if (text.length > length) {
    element.textContent = text.split("").slice(0, length).join("") + "...";
  }
}

function formatDateHour(selector) {
  const element = document.querySelector(selector);
  if (!element) return;
  const dateString = element.dataset.date;
  if (!dateString) return;
  const date = new Date(dateString);
  element.textContent = date.getHours() + ":" + date.getMinutes();
}

// show QR code
function handleQRCode(element, id) {
  const dialog = document.getElementById(id);
  const dialogContent = dialog.querySelector(".content-wrapper");
  if (!dialogContent) return;
  openDialog(id, "qrcode");
  dialogContent.textContent = "";
  const destination = getQRDestination(element.dataset.target, element.dataset.protected === "true");
  dialogContent.appendChild(createQRDestinationElement(destination));
  const qrWrapper = document.createElement("div");
  qrWrapper.className = "qr-code";
  dialogContent.appendChild(qrWrapper);
  const qrUrl = element.dataset.qrUrl || `${element.dataset.url}/qr`;
  new QRCode(qrWrapper, {
    text: qrUrl,
    width: 200,
    height: 200,
    colorDark : "#000000",
    colorLight : "#ffffff",
    correctLevel : QRCode.CorrectLevel.H
  });

  const actions = document.createElement("div");
  actions.className = "qr-actions";

  const downloadButton = document.createElement("button");
  downloadButton.type = "button";
  downloadButton.className = "primary";
  downloadButton.textContent = "Download QR";
  downloadButton.addEventListener("click", () => {
    downloadQRCode(qrWrapper, "qr-code.png");
  });

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "secondary";
  copyButton.textContent = "Copy QR link";
	copyButton.setAttribute("aria-live", "polite");
	copyButton.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(qrUrl);
			copyButton.textContent = "Copied";
			setTimeout(() => { copyButton.textContent = "Copy QR link"; }, 1800);
		} catch {
			const link = document.createElement("input");
			link.readOnly = true;
			link.value = qrUrl;
			link.setAttribute("aria-label", "QR link to copy");
			actions.replaceChild(link, copyButton);
			link.select();
		}
	});

  actions.append(downloadButton, copyButton);
  dialogContent.appendChild(actions);
}

function getQRDestination(target, isProtected) {
  if (isProtected) {
    return { type: "protected", label: "Protected link" };
  }

  const value = String(target || "");
  const lowerValue = value.toLowerCase();

  if (lowerValue.startsWith("payto://")) {
    return {
      type: "payto",
      label: value.replace(/^payto:\/\//i, "").split("/")[0]
    };
  }

  if (lowerValue.startsWith("ipfs://")) {
    return {
      type: "ipfs",
      label: value.replace(/^ipfs:\/\//i, "").split("/")[0]
    };
  }

  if (lowerValue.startsWith("magnet:")) {
    return {
      type: "magnet",
      label: "Magnet link"
    };
  }

  try {
    const host = new URL(value).host.replace(/^www\./i, "");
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
  } catch {
    const host = value.replace(/^\w+:\/\//, "").split("/")[0].replace(/^www\./i, "");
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
}

function createQRDestinationElement(destination) {
  const wrapper = document.createElement("div");
  wrapper.className = `qr-destination ${destination.type}`;

  if (destination.type === "protected") {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "lucide lucide-lock");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("width", "18");
    rect.setAttribute("height", "11");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "11");
    rect.setAttribute("rx", "2");
    rect.setAttribute("ry", "2");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M7 11V7a5 5 0 0 1 10 0v4");
    icon.append(rect, path);
    wrapper.appendChild(icon);
  }

  if (destination.type === "payto" || destination.type === "ipfs") {
    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = destination.type === "payto"
      ? "https://corecdn.info/mark/32/payto.svg"
      : "/images/ipfs-light.svg";
    wrapper.appendChild(icon);
  }

  if (destination.type === "magnet") {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "lucide lucide-magnet");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    const path1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path1.setAttribute("d", "m12 15 4 4");
    const path2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path2.setAttribute("d", "M2.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.029-6.029a1 1 0 1 1 3 3l-6.029 6.029a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.365-6.367A1 1 0 0 0 8.716 4.282z");
    const path3 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path3.setAttribute("d", "m5 8 4 4");
    icon.append(path1, path2, path3);
    wrapper.appendChild(icon);
  }

  if (destination.type === "tor") {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", "lucide lucide-target");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    [10, 6, 2].forEach(radius => {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", "12");
      circle.setAttribute("cy", "12");
      circle.setAttribute("r", String(radius));
      icon.appendChild(circle);
    });
    wrapper.appendChild(icon);
  }

  const label = document.createElement("span");
  label.textContent = destination.label;
  wrapper.appendChild(label);
  return wrapper;
}

function getQRCodeImage(qrRoot) {
  const root = typeof qrRoot === "string" ? document.querySelector(qrRoot) : qrRoot;
  if (!root) return null;

  const img = root.querySelector("img");
  if (img?.src) return img.src;

  const canvas = root.querySelector("canvas");
  if (canvas) return canvas.toDataURL("image/png");

  return null;
}

function downloadQRCode(qrRoot, filename) {
  const source = getQRCodeImage(qrRoot);
  if (!source) return;

  const link = document.createElement("a");
  link.href = source;
  link.download = filename || "qr-code.png";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function renderQRCodePage() {
  const qrRoot = document.getElementById("qr-page-code");
  if (!qrRoot || qrRoot.dataset.rendered) return;
  qrRoot.dataset.rendered = "true";
  new QRCode(qrRoot, {
    text: qrRoot.dataset.url,
    width: 260,
    height: 260,
    colorDark : "#000000",
    colorLight : "#ffffff",
    correctLevel : QRCode.CorrectLevel.H
  });
}

function focusProtectedPasswordInput() {
  const input = document.getElementById("protected-link-password");
  if (!input) return;
  input.focus();
}

async function handleShortURLCopyLink(element) {
	const clipboard = element.closest(".clipboard");
	if (!clipboard || clipboard.classList.contains("copied")) return;
	try {
		await navigator.clipboard.writeText(element.dataset.url);
		clipboard.classList.add("copied");
		setTimeout(() => clipboard.classList.remove("copied"), 1400);
	} catch {
		const link = clipboard.nextElementSibling;
		link.textContent = element.dataset.url;
		window.getSelection().selectAllChildren(link);
	}
}

function openDialog(id, name) {
	const dialog = document.getElementById(id);
	if (!dialog) return;
	dialog.classList.toggle("qrcode", name === "qrcode");
	dialog.showModal();
}

function closeDialog() {
	document.querySelector("dialog.dialog[open]")?.close();
}

document.addEventListener("click", event => {
	if (event.target.matches("dialog.dialog")) closeDialog();
});

// handle navigation in the table of links
function setLinksLimit(event) {
  const buttons = Array.from(document.querySelectorAll("table .nav .limit button"));
  const limitInput = document.querySelector("#limit");
  if (!limitInput || !buttons || !buttons.length) return;
  limitInput.value = event.target.textContent;
  buttons.forEach(b => {
    b.disabled = b.textContent === event.target.textContent;
  });
}

function setLinksSkip(event, action) {
  const buttons = Array.from(document.querySelectorAll("table .nav .pagination button"));
  const limitElm = document.querySelector("#limit");
  const totalElm = document.querySelector("#total");
  const skipElm = document.querySelector("#skip");
  if (!buttons || !limitElm || !totalElm || !skipElm) return;
  const skip = parseInt(skipElm.value);
  const limit = parseInt(limitElm.value);
  const total = parseInt(totalElm.value);
  skipElm.value = action === "next" ? skip + limit : Math.max(skip - limit, 0);
  document.querySelectorAll(".pagination .next").forEach(elm => {
    elm.disabled = total <= parseInt(skipElm.value) + limit;
  });
  document.querySelectorAll(".pagination .prev").forEach(elm => {
    elm.disabled = parseInt(skipElm.value) <= 0;
  });
}

function updateLinksNav() {
  const totalElm = document.querySelector("#total");
  const skipElm = document.querySelector("#skip");
  const limitElm = document.querySelector("#limit");
  if (!totalElm || !skipElm || !limitElm) return;
  const total = parseInt(totalElm.value);
  const skip = parseInt(skipElm.value);
  const limit = parseInt(limitElm.value);
  document.querySelectorAll(".pagination .next").forEach(elm => {
    elm.disabled = total <= skip + limit;
  });
  document.querySelectorAll(".pagination .prev").forEach(elm => {
    elm.disabled = skip <= 0;
  });
}

function resetTableNav() {
  const totalElm = document.querySelector("#total");
  const skipElm = document.querySelector("#skip");
  const limitElm = document.querySelector("#limit");
  if (!totalElm || !skipElm || !limitElm) return;
  skipElm.value = 0;
  limitElm.value = 10;
  const total = parseInt(totalElm.value);
  const skip = parseInt(skipElm.value);
  const limit = parseInt(limitElm.value);
  document.querySelectorAll(".pagination .next").forEach(elm => {
    elm.disabled = total <= skip + limit;
  });
  document.querySelectorAll(".pagination .prev").forEach(elm => {
    elm.disabled = skip <= 0;
  });
  document.querySelectorAll("table .nav .limit button").forEach(b => {
    b.disabled = b.textContent === limit.toString();
  });
}

function updateLinksSortIndicators() {
	const sort = document.querySelector("#main-table-wrapper #sort")?.value || "";
	const direction = document.querySelector("#main-table-wrapper #direction")?.value || "";

	document.querySelectorAll("#main-table-wrapper .column-sort").forEach(button => {
		button.classList.remove("sort-asc", "sort-desc");
		button.closest("th")?.removeAttribute("aria-sort");
		if (button.dataset.sort !== sort || !direction) return;

		button.classList.add(direction === "asc" ? "sort-asc" : "sort-desc");
		button.closest("th")?.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");
	});
}

function cycleLinksSort(event, column) {
	event.preventDefault();
	const table = event.target.closest("table");
	const sortInput = table?.querySelector("#sort");
	const directionInput = table?.querySelector("#direction");
	if (!table || !sortInput || !directionInput) return;

	if (sortInput.value !== column || !directionInput.value) {
		sortInput.value = column;
		directionInput.value = "asc";
	} else if (directionInput.value === "asc") {
		directionInput.value = "desc";
	} else {
		sortInput.value = "";
		directionInput.value = "";
	}

	resetTableNav();
	updateLinksSortIndicators();
	htmx.trigger(table, "sortLinks");
}

// htmx prefetch extension
// https://github.com/bigskysoftware/htmx-extensions/blob/main/src/preload/README.md
htmx.defineExtension("preload", {
  onEvent: function(name, event) {
    if (name !== "htmx:afterProcessNode") {
      return
    }
    var attr = function(node, property) {
      if (node == undefined) { return undefined }
      return node.getAttribute(property) || node.getAttribute("data-" + property) || attr(node.parentElement, property)
    }
    var load = function(node) {
      var done = function(html) {
        if (!node.preloadAlways) {
          node.preloadState = "DONE"
        }

        if (attr(node, "preload-images") == "true") {
          document.createElement("div").innerHTML = html
        }
      }

      return function() {
        if (node.preloadState !== "READY") {
          return
        }
        var hxGet = node.getAttribute("hx-get") || node.getAttribute("data-hx-get")
        if (hxGet) {
          htmx.ajax("GET", hxGet, {
            source: node,
            handler: function(elt, info) {
              done(info.xhr.responseText)
            }
          })
          return
        }
        if (node.getAttribute("href")) {
          var r = new XMLHttpRequest()
          r.open("GET", node.getAttribute("href"))
          r.onload = function() { done(r.responseText) }
          r.send()
        }
      }
    }
    var init = function(node) {
      if (node.getAttribute("href") + node.getAttribute("hx-get") + node.getAttribute("data-hx-get") == "") {
        return
      }
      if (node.preloadState !== undefined) {
        return
      }
      var on = attr(node, "preload") || "mousedown"
      const always = on.indexOf("always") !== -1
      if (always) {
        on = on.replace("always", "").trim()
      }
      node.addEventListener(on, function(evt) {
        if (node.preloadState === "PAUSE") {
          node.preloadState = "READY"
          if (on === "mouseover") {
            window.setTimeout(load(node), 100)
          } else {
            load(node)()
          }
        }
      })
      switch (on) {
        case "mouseover":
          node.addEventListener("touchstart", load(node))
          node.addEventListener("mouseout", function(evt) {
            if ((evt.target === node) && (node.preloadState === "READY")) {
              node.preloadState = "PAUSE"
            }
          })
          break

        case "mousedown":
          node.addEventListener("touchstart", load(node))
          break
      }
      node.preloadState = "PAUSE"
      node.preloadAlways = always
      htmx.trigger(node, "preload:init")
    }
    const parent = event.target || event.detail.elt;
    parent.querySelectorAll("[preload]").forEach(function(node) {
      init(node)
      node.querySelectorAll("a,[hx-get],[data-hx-get]").forEach(init)
    })
  }
})

function getShortenerTargetProtocol(targetValue) {
  const value = String(targetValue || "").trim().toLowerCase();
  if (value.startsWith("payto://")) return "payto";
  if (value.startsWith("ipfs://")) return "ipfs";
  if (value.startsWith("magnet:")) return "magnet";
  return null;
}

function getDomainOptions(select) {
  if (!select._domainOptions) {
    const options = Array.from(select.options).map(option => ({
      option,
      protocol: option.dataset.protocol || "custom"
    }));

    [
      ["payto", select.dataset.paytoDomain],
      ["ipfs", select.dataset.ipfsDomain],
      ["magnet", select.dataset.magnetDomain]
    ].forEach(([protocol, domain]) => {
      if (!domain || options.some(({ option }) => option.value === domain)) return;

      const option = document.createElement("option");
      option.value = domain;
      option.textContent = domain;
      option.dataset.protocol = protocol;
      option.disabled = true;
      option.hidden = true;
      option.style.display = "none";

      options.push({ option, protocol });
    });

    select._domainOptions = options;
  }
  return select._domainOptions;
}

function updateCustomURLDomainLabel(select) {
  const label = document.getElementById("customurl-label-value");
  if (!label) return;
  label.textContent = `${select.value}/`;
}

function syncDomainOptions(select, protocol) {
  const options = getDomainOptions(select);
  const selectedValue = select.value;
  options.forEach(({ option, protocol: optionProtocol }) => {
    const isProtocolDomain = optionProtocol === "payto" || optionProtocol === "ipfs" || optionProtocol === "magnet";
    if (isProtocolDomain) {
      option.disabled = true;
      option.hidden = true;
      option.style.display = "none";
    }
  });
  const visibleOptions = options.filter(({ protocol: optionProtocol }) => {
    const isProtocolDomain = optionProtocol === "payto" || optionProtocol === "ipfs" || optionProtocol === "magnet";
    return !isProtocolDomain || optionProtocol === protocol;
  });
  select.replaceChildren(...visibleOptions.map(({ option }) => {
    option.disabled = false;
    option.hidden = false;
    option.style.display = "";
    return option;
  }));

  const selectedIsVisible = visibleOptions.some(({ option }) => option.value === selectedValue);
  if (selectedIsVisible) {
    select.value = selectedValue;
  } else {
    select.value = select.querySelector('option[data-protocol="default"]')?.value || select.options[0]?.value || "";
  }

  updateCustomURLDomainLabel(select);
}

function updateProtocolOptions() {
  const targetInput = document.getElementById("target");
  const domainSelect = document.getElementById("domain");
  if (!targetInput || !domainSelect) return;

  const protocol = getShortenerTargetProtocol(targetInput.value);
  syncDomainOptions(domainSelect, protocol);
	syncPaymentFormats(targetInput, document.getElementById("use_gateway"), document.getElementById("payment-format"), document.getElementById("payment-format-label"));

  const gatewayLabel = document.getElementById("gateway-label");
  const gatewayCheckbox = document.getElementById("use_gateway");
  const gatewayText = document.getElementById("gateway-label-text");
	if (gatewayLabel && gatewayCheckbox && gatewayText) {
		setGatewayLabel(protocol, gatewayLabel, gatewayCheckbox, null, gatewayText);
	}
	setPlayerLabel(
		protocol,
		document.getElementById("player-label"),
		document.getElementById("include_player")
	);
}

function setPlayerLabel(protocol, label, checkbox, hidden) {
	if (!label || !checkbox) return;
	const visible = protocol === "magnet";
	const allowed = checkbox.dataset.playerAllowed !== "false";
	label.classList.toggle("is-visible", visible);
	label.classList.toggle("hidden", !visible);
	checkbox.disabled = !visible || !allowed;
	if (!visible) checkbox.checked = false;
	if (hidden) hidden.disabled = visible && allowed && checkbox.checked;
}

function setGatewayLabel(protocol, label, checkbox, hidden, text) {
  if (!label || !checkbox || !text) return;

  if (protocol === "payto" || protocol === "ipfs") {
    label.classList.add("is-visible");
    label.classList.remove("hidden");
    checkbox.disabled = false;
    text.textContent = protocol === "payto"
      ? "Use PayTo Gateway"
      : "Use IPFS Gateway";
    if (hidden) hidden.disabled = checkbox.checked;
    return;
  }

  label.classList.remove("is-visible");
  label.classList.add("hidden");
  checkbox.checked = false;
  checkbox.disabled = true;
  if (hidden) hidden.disabled = false;
  text.textContent = "Use Gateway";
}

function updateEditGatewayOptions(linkId) {
  const targetInput = document.getElementById(`edit-target-${linkId}`);
  const gatewayLabel = document.getElementById(`edit-gateway-label-${linkId}`);
  const gatewayCheckbox = document.getElementById(`edit-use_gateway-${linkId}`);
  const gatewayHidden = document.getElementById(`edit-use_gateway-hidden-${linkId}`);
  const gatewayText = document.getElementById(`edit-gateway-label-text-${linkId}`);
	if (!targetInput) return;

	syncPaymentFormats(targetInput, gatewayCheckbox, document.getElementById(`edit-payment-format-${linkId}`), document.getElementById(`edit-payment-format-label-${linkId}`));
  const protocol = getShortenerTargetProtocol(targetInput.value);
	if (gatewayLabel && gatewayCheckbox && gatewayHidden && gatewayText) {
		setGatewayLabel(protocol, gatewayLabel, gatewayCheckbox, gatewayHidden, gatewayText);
	}
	setPlayerLabel(
		protocol,
		document.getElementById(`edit-player-label-${linkId}`),
		document.getElementById(`edit-include_player-${linkId}`),
		document.getElementById(`edit-include_player-hidden-${linkId}`)
	);
}

function updateAllEditGatewayOptions() {
  document.querySelectorAll("[id^='edit-target-']").forEach(input => {
    updateEditGatewayOptions(input.id.replace("edit-target-", ""));
  });
}

function togglePaidLinkOptions(checkbox, linkId) {
  const suffix = linkId ? `-${linkId}` : "";
  const options = document.getElementById(linkId ? `edit-paid-options-${linkId}` : "paid-link-options");
  const descriptionLabel = document.getElementById(linkId ? `edit-description-label-${linkId}` : "description-label");
  const hidden = linkId ? document.getElementById(`edit-paid-hidden-${linkId}`) : null;
  const password = document.getElementById(linkId ? `edit-password-${linkId}` : "password");
  const passwordNote = linkId ? document.getElementById(`edit-password-paid-note-${linkId}`) : null;

  if (options) {
    options.classList.toggle("hidden", !checkbox.checked);
    options.querySelectorAll("input[name='payment_core_id'], input[name='payment_amount']").forEach(input => {
      input.required = checkbox.checked;
    });
  }
  if (descriptionLabel) {
    descriptionLabel.textContent = checkbox.checked ? "Public description" : "Description";
  }
  if (hidden) hidden.disabled = checkbox.checked;
  if (password) {
    password.disabled = checkbox.checked;
    password.placeholder = checkbox.checked
      ? "Disable the paid link first"
      : "Password...";
    if (checkbox.checked) password.value = "";
  }
  if (passwordNote) passwordNote.classList.toggle("hidden", !checkbox.checked);
}

function initPaidLinkOptions(root = document) {
  root.querySelectorAll("input[name='paid']").forEach(checkbox => {
    const editMatch = checkbox.closest("form")?.id?.match(/^edit-form-(.+)$/);
    togglePaidLinkOptions(checkbox, editMatch?.[1]);
  });
}

function updateDirectorySubcategories(select, suffix) {
	const container = document.getElementById(`directory-subcategories-${suffix}`);
	if (!select || !container) return;
	let visibleCount = 0;
	container.querySelectorAll("[data-category-id]").forEach(label => {
		const visible = label.dataset.categoryId === select.value;
		const checkbox = label.querySelector("input[type='checkbox']");
		label.dataset.categoryVisible = String(visible);
		label.classList.toggle("hidden", !visible);
		if (checkbox) {
			checkbox.disabled = !visible;
			if (!visible) checkbox.checked = false;
		}
		if (visible) visibleCount += 1;
	});
	container.classList.toggle("hidden", visibleCount === 0);
	if (!visibleCount) container.querySelector("details")?.removeAttribute("open");
	const search = container.querySelector("input[type='search']");
	if (search) search.value = "";
	updateDirectoryTopicSummary(container);
}

function updateTopicPickerSummary(details) {
	const label = details?.querySelector(".topic-picker-label");
	if (!details || !label) return;
	const selected = Array.from(details.querySelectorAll("[data-search-value] input[type='checkbox']:checked:not(:disabled), [data-search-value] input[data-topic-slug]:checked"))
		.map(input => input.closest("[data-search-value]")?.dataset.searchValue)
		.filter(Boolean)
		.sort((a, b) => a.localeCompare(b));
	const text = selected.length ? selected.join(", ") : "Genres and topics";
	label.textContent = text;
	details.querySelector("summary")?.setAttribute("title", selected.length ? text : "Choose genres and topics");
}

function updateDirectoryTopicSummary(container) {
	updateTopicPickerSummary(container?.querySelector(".directory-topic-picker"));
}

function initDirectorySubcategories(root = document) {
	root.querySelectorAll("select[name='directory_category_id']").forEach(select => {
		const formId = select.closest("form")?.id || "";
		const editMatch = formId.match(/^edit-form-(.+)$/);
		updateDirectorySubcategories(select, editMatch?.[1] || "create");
	});
}

document.getElementById("category-search")?.addEventListener("input", event => {
	const query = event.target.value.trim().toLowerCase();
	const directory = event.target.closest(".discovery");
	for (const card of directory.querySelectorAll(".category-card")) {
		card.hidden = !card.querySelector("strong").textContent.toLowerCase().includes(query);
	}
	directory.querySelector(".empty-state").hidden = !!directory.querySelector(".category-card:not([hidden])");
});

function filterDiscoverySubcategories(input) {
	const search = input.value.trim().toLowerCase();
	const details = input.closest("details");
	const selectedCategory = details?.classList.contains("directory-topic-picker")
		? details.closest("form")?.querySelector("select[name='directory_category_id']")?.value
		: null;
	details?.querySelectorAll("[data-search-value]").forEach(label => {
		const categoryVisible = !label.dataset.categoryId || label.dataset.categoryId === selectedCategory;
		const searchMatch = label.dataset.searchValue.toLowerCase().includes(search);
		label.classList.toggle("hidden", !categoryVisible || !searchMatch);
	});
}

function enforceSelectedTopicCategory(details) {
	if (!details?.classList.contains("directory-topic-picker")) return;
	const selectedCategory = details.closest("form")?.querySelector("select[name='directory_category_id']")?.value;
	details.querySelectorAll("[data-category-id]").forEach(label => {
		const visible = label.dataset.categoryId === selectedCategory;
		label.dataset.categoryVisible = String(visible);
		label.classList.toggle("hidden", !visible);
		const checkbox = label.querySelector("input[type='checkbox']");
		if (checkbox) checkbox.disabled = !visible;
	});
}

function updateDiscoveryTopics(checkbox) {
	const form = checkbox.closest("form");
	if (!form) return;
	const hidden = form.querySelector("input[name='topics']");
	if (!hidden) return;
	hidden.value = Array.from(form.querySelectorAll("[data-topic-slug]:checked"))
		.map(input => input.dataset.topicSlug)
		.join(",");
	const details = checkbox.closest("details");
	if (details) {
		details.dataset.topicsDirty = "true";
		updateTopicPickerSummary(details);
	}
}

function applyDiscoveryTopics(details) {
	if (!details || details.dataset.topicsDirty !== "true") return;
	delete details.dataset.topicsDirty;
	const form = details.closest("form.discovery-filter");
	if (form) form.requestSubmit();
}

function closeDiscoveryPickers(except) {
	document.querySelectorAll(".discovery-filter details[open], .directory-topic-picker[open]").forEach(details => {
		if (details !== except) details.removeAttribute("open");
	});
}

function initDiscoveryPickers(root = document) {
	root.querySelectorAll(".discovery-filter details, .directory-topic-picker").forEach(details => {
		if (details.dataset.pickerReady === "true") return;
		details.dataset.pickerReady = "true";
		if (details.classList.contains("directory-topic-picker")) {
			details.addEventListener("change", () => updateDirectoryTopicSummary(details.closest(".directory-subcategories")));
			updateDirectoryTopicSummary(details.closest(".directory-subcategories"));
		}
		details.addEventListener("toggle", () => {
			if (!details.open) {
				applyDiscoveryTopics(details);
				return;
			}
			closeDiscoveryPickers(details);
			const search = details.querySelector("input[type='search']");
			if (search) requestAnimationFrame(() => search.focus());
		});
	});
}

document.addEventListener("pointerdown", event => {
	if (!event.target.closest(".discovery-filter details, .directory-topic-picker")) closeDiscoveryPickers();
}, true);

document.addEventListener("mousedown", event => {
	const path = event.composedPath();
	document.querySelectorAll(".discovery-filter details[open], .directory-topic-picker[open]").forEach(details => {
		if (!path.includes(details)) details.open = false;
	});
}, true);

document.addEventListener("click", event => {
	if (!event.target.closest(".discovery-filter details, .directory-topic-picker")) closeDiscoveryPickers();
}, true);

document.addEventListener("change", event => {
	const details = event.target.closest?.(".discovery-subcategory-picker");
	if (details && event.target.matches("input[type='checkbox']")) updateTopicPickerSummary(details);
});

document.addEventListener("toggle", event => {
	const details = event.target;
	if (details?.open && details.classList?.contains("directory-topic-picker")) {
		enforceSelectedTopicCategory(details);
		const search = details.querySelector("input[type='search']");
		if (search?.value) filterDiscoverySubcategories(search);
	}
}, true);

document.addEventListener("keydown", event => {
	if (event.key === "Enter") {
		const details = event.target.closest?.(".discovery-subcategory-picker");
		if (details?.open) {
			event.preventDefault();
			details.removeAttribute("open");
			return;
		}
	}
	if (event.key === "Escape") closeDiscoveryPickers();
});

function initReportEmailForm() {
  const form = document.getElementById("report-email-form");
  if (!form) return;

  const link = document.getElementById("report-email-link");
  const subject = document.getElementById("report-email-subject");
  const status = document.getElementById("report-link-status");
  const submit = document.getElementById("report-email-submit");
  if (!link || !subject || !status || !submit) return;

  const verified = status.dataset.verified === "true";
  const ready = verified && !!subject.value;
  submit.classList.toggle("disabled", !ready);
  submit.setAttribute("aria-disabled", String(!ready));
  submit.href = ready
    ? `mailto:${submit.dataset.reportEmail}?subject=${encodeURIComponent(subject.value)}&body=${encodeURIComponent(`Reported link: ${link.value}`)}`
    : "#";
}

document.body.addEventListener("change", event => {
  if (event.target.closest("#report-email-form")) initReportEmailForm();
});

// filter domains based on target URL for shortener form
async function filterDomainsByTarget(targetValue) {
  updateProtocolOptions();
}

document.body.addEventListener("htmx:afterSwap", function(event) {
	if (event.target.matches(".shortener")) event.target.querySelector(".copy-result")?.focus();
  updateProtocolOptions();
  updateAllEditGatewayOptions();
  initPaidLinkOptions(document);
  initDirectorySubcategories(document);
	initDiscoveryPickers(document);
  initFieldValidation(document);
  initApiKeyModal(document);
  initApiKeyForms(document);
  initReportEmailForm();
  renderQRCodePage();
  focusProtectedPasswordInput();
});
document.body.addEventListener("htmx:afterSettle", function(event) {
	initDirectorySubcategories(event.target || document);
	initDiscoveryPickers(event.target || document);
});
document.body.addEventListener("htmx:oobAfterSwap", function(event) {
	initDirectorySubcategories(event.target || document);
	initDiscoveryPickers(event.target || document);
});
document.addEventListener("DOMContentLoaded", function() {
  updateProtocolOptions();
  updateAllEditGatewayOptions();
  initPaidLinkOptions(document);
  initDirectorySubcategories(document);
	initDiscoveryPickers(document);
  initFieldValidation(document);
  initApiKeyModal(document);
  initApiKeyForms(document);
  initReportEmailForm();
  renderQRCodePage();
  focusProtectedPasswordInput();
});

// validate target URL for link editing
async function validateTargetForEdit(linkId, targetValue) {
  if (!targetValue) return;

  // Since ALIASES functionality was removed, no validation needed
  const targetInput = document.getElementById(`edit-target-${linkId}`);
  if (!targetInput) return;

  // Remove any existing error state
  targetInput.classList.remove('error');
  const errorElement = targetInput.parentNode.querySelector('.error');
  if (errorElement) {
    errorElement.remove();
  }
}

const paymentFormatLabels = {
	payto: "PayTo", epc: "EPC SEPA", khqr: "KHQR", laoqr: "Lao QR",
	duitnow: "DuitNow", mmqr: "MMQR", paynow: "PayNow", promptpay: "PromptPay", vietqr: "VietQR"
};

function syncPaymentFormats(targetInput, gateway, select, label) {
	if (!select || !label || !gateway) return;
	clearTimeout(select.formatTimer);
	select.formatController?.abort();
	const target = targetInput.value.trim();
	const enabled = gateway.checked && getShortenerTargetProtocol(target) === "payto";
	label.classList.add("hidden");
	select.disabled = true;
	if (!enabled) return;
	select.formatTimer = setTimeout(async () => {
		const controller = new AbortController();
		select.formatController = controller;
		try {
			const response = await fetch(`/api/links/payment-formats?target=${encodeURIComponent(target)}`, { signal: controller.signal });
			if (!response.ok) return;
			const { formats } = await response.json();
			if (controller.signal.aborted || targetInput.value.trim() !== target) return;
			const selected = select.dataset.selected || select.value || "payto";
			delete select.dataset.selected;
			select.replaceChildren(...formats.map(format => new Option(paymentFormatLabels[format] || format, format)));
			select.value = formats.includes(selected) ? selected : "payto";
			select.disabled = false;
			label.classList.toggle("hidden", formats.length <= 1);
		} catch (error) {
			if (error.name !== "AbortError") console.error("Could not load payment QR formats", error);
		}
	}, 200);
}
