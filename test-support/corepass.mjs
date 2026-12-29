import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { encodeCBOR } from "@levischuck/tiny-cbor";

const sha256 = value => createHash("sha256").update(value).digest();
const b64 = value => Buffer.from(value).toString("base64url");

// Disposable authenticator. The server verifies real P-256 assertions with
// the RP, origin, credential and one-use challenge from the browser session.
export function authenticator(origin, aaguid = Buffer.from("corepassidentity")) {
	const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
	const { x, y } = publicKey.export({ format: "jwk" });
	const credential = randomBytes(32);
	const id = b64(credential);
	const key = encodeCBOR(new Map([
		[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")],
	]));
	let counter = 0;
	return {
		id,
		respond(options) {
			const create = Boolean(options.rp);
			const client = JSON.stringify({ type: create ? "webauthn.create" : "webauthn.get", origin, challenge: options.challenge });
			const flags = Buffer.alloc(5);
			flags[0] = create ? 0x45 : 0x05;
			flags.writeUInt32BE(counter++, 1);
			const authData = Buffer.concat([sha256(options.rp?.id || options.rpId), flags,
				...create ? [aaguid, Buffer.from([0, credential.length]), credential, key] : [],
			]);
			const response = { clientDataJSON: b64(client) };
			if (create) {
				response.attestationObject = b64(encodeCBOR(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]])));
				response.transports = ["internal"];
			} else {
				response.authenticatorData = b64(authData);
				response.signature = b64(sign("sha256", Buffer.concat([authData, sha256(client)]), privateKey));
			}
			return { id, rawId: id, type: "public-key", response, clientExtensionResults: {} };
		},
	};
}

export function identity() {
	const { privateKey, publicKey } = generateKeyPairSync("ed448");
	const key = publicKey.export({ format: "der", type: "spki" }).subarray(-57);
	const body = createHash("sha3-256").update(key).digest("hex").slice(-40);
	const digits = (body + "cb00").replace(/[a-f]/g, c => String(c.charCodeAt(0) - 87));
	const coreId = "cb" + String(98n - BigInt(digits) % 97n).padStart(2, "0") + body;
	return {
		coreId,
		request(path, fields) {
			const payload = { coreId, timestamp: Date.now() * 1000, ...fields };
			const canonical = JSON.stringify(payload, (_, value) => value && typeof value === "object"
				? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
			const signature = sign(null, Buffer.from("POST\n" + path + "\n" + canonical), privateKey);
			return {
				method: "POST",
				headers: { "Content-Type": "application/json", "X-Public-Key": key.toString("hex"), "X-Signature": signature.toString("hex") },
				body: JSON.stringify(payload),
			};
		},
	};
}
