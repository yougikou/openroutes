const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_CLEANUP_REQUEST_BYTES = 32 * 1024;
const GITHUB_API_VERSION = "2022-11-28";

const IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

function configuredOrigins(env) {
  return new Set((env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean));
}

function corsHeaders(origin, allowedOrigins) {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });

  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }

  return headers;
}

function jsonResponse(body, status, headers) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

async function rateLimitUser(env, userId, headers) {
  if (!env.UPLOAD_RATE_LIMITER || typeof env.UPLOAD_RATE_LIMITER.limit !== "function") {
    return jsonResponse({ error: "Submission protection is not configured." }, 503, headers);
  }

  try {
    const { success } = await env.UPLOAD_RATE_LIMITER.limit({ key: String(userId) });
    if (success) return null;
    const limitedHeaders = new Headers(headers);
    limitedHeaders.set("Retry-After", "60");
    return jsonResponse({ error: "Too many submission requests. Please try again in a minute." }, 429, limitedHeaders);
  } catch {
    return jsonResponse({ error: "Submission protection is temporarily unavailable." }, 503, headers);
  }
}

function base64Url(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x2000));
  }

  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function encodeDerLength(length) {
  if (length < 0x80) return Uint8Array.of(length);

  const bytes = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>>= 8;
  }

  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function derElement(tag, value) {
  const length = encodeDerLength(value.length);
  const result = new Uint8Array(1 + length.length + value.length);
  result[0] = tag;
  result.set(length, 1);
  result.set(value, 1 + length.length);
  return result;
}

function concatenateBytes(...values) {
  const result = new Uint8Array(values.reduce((total, value) => total + value.length, 0));
  let offset = 0;
  for (const value of values) {
    result.set(value, offset);
    offset += value.length;
  }
  return result;
}

function privateKeyDer(pem) {
  const match = pem.match(/-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----([\s\S]+?)-----END \1-----/);
  if (!match) throw new Error("GitHub App private key is not a supported PEM key.");

  const binary = atob(match[2].replace(/\s/g, ""));
  const keyBytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (match[1] === "PRIVATE KEY") return keyBytes;
  if (match[1] !== "RSA PRIVATE KEY") {
    throw new Error("GitHub App private key must be an RSA private key.");
  }

  // Web Crypto accepts PKCS#8. GitHub currently downloads RSA keys in PKCS#1,
  // so wrap the PKCS#1 bytes in a PKCS#8 PrivateKeyInfo structure.
  const rsaAlgorithm = Uint8Array.of(
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86,
    0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  );
  const version = Uint8Array.of(0x02, 0x01, 0x00);
  const privateKey = derElement(0x04, keyBytes);
  return derElement(0x30, concatenateBytes(version, rsaAlgorithm, privateKey));
}

async function createAppJwt(env) {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    throw new Error("GitHub App credentials are not configured on the Worker.");
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = base64Url(new TextEncoder().encode(JSON.stringify({
    iat: now - 60,
    exp: now + 540,
    iss: env.GITHUB_APP_ID,
  })));
  const unsignedToken = `${header}.${payload}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    privateKeyDer(env.GITHUB_APP_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsignedToken),
  );

  return `${unsignedToken}.${base64Url(new Uint8Array(signature))}`;
}

async function createInstallationToken(env) {
  if (!env.GITHUB_APP_INSTALLATION_ID) {
    throw new Error("GitHub App installation ID is not configured on the Worker.");
  }

  const appJwt = await createAppJwt(env);
  const response = await fetch(
    `https://api.github.com/app/installations/${encodeURIComponent(env.GITHUB_APP_INSTALLATION_ID)}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${appJwt}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": "openroutes-pwa",
      },
      body: "{}",
    },
  );

  if (!response.ok) {
    throw new Error(`GitHub App installation token request failed (${response.status}).`);
  }

  const data = await response.json();
  if (!data.token) throw new Error("GitHub did not return an installation token.");
  return data.token;
}

async function verifyGithubUser(token) {
  const response = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": "openroutes-pwa",
    },
  });

  if (!response.ok) return null;
  const user = await response.json();
  return Number.isInteger(user.id) && user.id > 0 && typeof user.login === "string" ? user : null;
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function receiptSigningKey(env) {
  if (!env.GITHUB_APP_PRIVATE_KEY) throw new Error("GitHub App credentials are not configured on the Worker.");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.GITHUB_APP_PRIVATE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function createCleanupReceipt(fileName, userId, env) {
  const payload = base64Url(new TextEncoder().encode(JSON.stringify({
    fileName,
    userId,
    expiresAt: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
  })));
  const key = await receiptSigningKey(env);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${base64Url(new Uint8Array(signature))}`;
}

async function verifyCleanupReceipt(receipt, env) {
  if (typeof receipt !== "string" || receipt.length > 4096) return null;
  const [payload, signature, extra] = receipt.split(".");
  if (!payload || !signature || extra !== undefined) return null;

  try {
    const key = await receiptSigningKey(env);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signature),
      new TextEncoder().encode(payload),
    );
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
    if (!Number.isSafeInteger(data.userId) ||
        !/^[A-Za-z0-9_-]{1,70}_[0-9a-f-]{36}\.(geojson|jpg|png|webp|gif)$/.test(data.fileName) ||
        !Number.isSafeInteger(data.expiresAt)) return null;
    return data;
  } catch {
    return null;
  }
}

function repositoryInfo(env) {
  const owner = env.GITHUB_REPO_OWNER;
  const repo = env.GITHUB_REPO_NAME;
  if (!owner || !repo) throw new Error("GitHub repository is not configured on the Worker.");
  return { owner, repo };
}

async function getInboxRelease(token, env) {
  const { owner, repo } = repositoryInfo(env);
  const apiRoot = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "openroutes-pwa",
  };

  const getRelease = async () => {
    const response = await fetch(`${apiRoot}/releases/tags/inbox`, { headers });
    if (response.ok) return response.json();
    if (response.status === 404) return null;
    throw new Error(`Could not access the inbox Release (${response.status}).`);
  };

  return getRelease();
}

async function getOrCreateInboxRelease(token, env) {
  const { owner, repo } = repositoryInfo(env);
  const existing = await getInboxRelease(token, env);
  if (existing) return existing;

  const apiRoot = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "openroutes-pwa",
  };

  const createResponse = await fetch(`${apiRoot}/releases`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      tag_name: "inbox",
      name: "Inbox",
      body: "Temporary storage for route submissions.",
      draft: false,
      prerelease: false,
    }),
  });

  if (createResponse.ok) return createResponse.json();

  // Another submission may have created the inbox Release concurrently.
  const afterCreate = await getInboxRelease(token, env);
  if (afterCreate) return afterCreate;

  throw new Error(`Could not create the inbox Release (${createResponse.status}).`);
}

async function readLimitedBody(request, maxBytes = MAX_UPLOAD_BYTES) {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Request exceeds the ${maxBytes} byte limit.`);
  }

  if (!request.body) throw new Error("Upload body is empty.");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Request exceeds the ${maxBytes} byte limit.`);
    }
    chunks.push(value);
  }

  if (total === 0) throw new Error("Upload body is empty.");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function imageSignatureMatches(bytes, contentType) {
  if (contentType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === "image/png") {
    return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
      .every((byte, index) => bytes[index] === byte);
  }
  if (contentType === "image/gif") {
    const signature = new TextDecoder().decode(bytes.subarray(0, 6));
    return signature === "GIF87a" || signature === "GIF89a";
  }
  if (contentType === "image/webp") {
    return bytes.length >= 12 &&
      new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
      new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP";
  }
  return false;
}

function safeBaseName(value) {
  const withoutExtension = value.replace(/\.[^.]*$/, "");
  const normalized = withoutExtension
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 70);
  return normalized || "upload";
}

function uploadDetails(requestUrl, contentType) {
  const url = new URL(requestUrl);
  const kind = url.searchParams.get("type");
  const suppliedName = url.searchParams.get("name") || "upload";

  if (kind === "geojson") {
    if (contentType !== "application/json") {
      throw new Error("Route uploads must use application/json.");
    }
    return { kind, extension: "geojson", fileName: `${safeBaseName(suppliedName)}_${crypto.randomUUID()}.geojson` };
  }

  const extension = IMAGE_TYPES.get(contentType);
  if (kind !== "image" || !extension) {
    throw new Error("Only GeoJSON and JPEG, PNG, WebP, or GIF images are accepted.");
  }

  return { kind, extension, fileName: `${safeBaseName(suppliedName)}_${crypto.randomUUID()}.${extension}` };
}

async function uploadToInboxRelease(bytes, contentType, fileName, token, env, userId) {
  const release = await getOrCreateInboxRelease(token, env);
  const uploadUrl = release.upload_url.replace(/\{.*$/, "");
  const target = new URL(uploadUrl);
  if (target.origin !== "https://uploads.github.com") {
    throw new Error("GitHub returned an unexpected Release upload URL.");
  }
  target.searchParams.set("name", fileName);

  const response = await fetch(target, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": contentType,
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": "openroutes-pwa",
    },
    body: bytes,
  });

  if (!response.ok) {
    throw new Error(`GitHub rejected the file upload (${response.status}).`);
  }

  const asset = await response.json();
  if (!asset.browser_download_url) throw new Error("GitHub did not return a download URL.");
  return {
    url: asset.browser_download_url,
    name: asset.name,
    cleanupToken: await createCleanupReceipt(asset.name, userId, env),
  };
}

async function deleteInboxAssets(receipts, userId, env) {
  const records = [];
  for (const receipt of receipts) {
    const record = await verifyCleanupReceipt(receipt, env);
    if (!record || record.userId !== userId) {
      return { error: "An upload cleanup receipt is invalid or belongs to another user.", status: 403 };
    }
    if (record.expiresAt < Math.floor(Date.now() / 1000)) {
      return { error: "An upload cleanup receipt has expired.", status: 410 };
    }
    records.push(record);
  }

  const installationToken = await createInstallationToken(env);
  const release = await getInboxRelease(installationToken, env);
  if (!release) return { deleted: 0 };

  const { owner, repo } = repositoryInfo(env);
  const apiRoot = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    Authorization: `Bearer ${installationToken}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "openroutes-pwa",
  };
  let deleted = 0;

  for (const record of records) {
    const asset = release.assets.find((item) => item.name === record.fileName);
    if (!asset) continue;
    const response = await fetch(`${apiRoot}/releases/assets/${asset.id}`, {
      method: "DELETE",
      headers,
    });
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`GitHub could not clean up an upload (${response.status}).`);
    deleted += 1;
  }

  return { deleted };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowedOrigins = configuredOrigins(env);
    const headers = corsHeaders(origin, allowedOrigins);

    if (origin && !allowedOrigins.has(origin)) {
      return jsonResponse({ error: "Origin is not allowed." }, 403, headers);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    if (url.pathname === "/exchange-token" && request.method === "POST") {
      try {
        const { code, client, redirect_uri: redirectUri } = await request.json();
        if (typeof code !== "string" || !code) {
          return jsonResponse({ error: "GitHub authorization code is required." }, 400, headers);
        }

        const isNative = client === "native";
        if (client !== undefined && client !== "web" && !isNative) {
          return jsonResponse({ error: "Invalid OAuth client type." }, 400, headers);
        }

        const clientId = isNative ? env.GITHUB_NATIVE_CLIENT_ID : env.GITHUB_CLIENT_ID;
        const clientSecret = isNative ? env.GITHUB_NATIVE_CLIENT_SECRET : env.GITHUB_CLIENT_SECRET;
        if (!clientId || !clientSecret) {
          return jsonResponse(
            { error: isNative ? "Native GitHub authentication is not configured." : "GitHub authentication is not configured." },
            503,
            headers,
          );
        }

        const tokenPayload = {
          client_id: clientId,
          client_secret: clientSecret,
          code,
        };
        if (isNative && redirectUri !== undefined) {
          if (redirectUri !== "oproutes://app/githubauth") {
            return jsonResponse({ error: "Invalid native OAuth redirect URI." }, 400, headers);
          }
          tokenPayload.redirect_uri = redirectUri;
        }

        const response = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(tokenPayload),
        });
        const data = await response.json();
        return jsonResponse(data, response.ok ? 200 : 502, headers);
      } catch {
        return jsonResponse({ error: "GitHub token exchange failed." }, 502, headers);
      }
    }

    if (url.pathname === "/upload" && request.method === "POST") {
      try {
        const authorization = request.headers.get("Authorization") || "";
        const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
        if (!tokenMatch) return jsonResponse({ error: "GitHub login is required." }, 401, headers);

        const user = await verifyGithubUser(tokenMatch[1]);
        if (!user) return jsonResponse({ error: "GitHub login has expired. Please sign in again." }, 401, headers);
        const rateLimitResponse = await rateLimitUser(env, user.id, headers);
        if (rateLimitResponse) return rateLimitResponse;

        const contentType = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
        const details = uploadDetails(request.url, contentType);
        const bytes = await readLimitedBody(request);

        if (details.kind === "geojson") {
          let geojson;
          try {
            geojson = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
          } catch {
            return jsonResponse({ error: "The route file is not valid JSON." }, 400, headers);
          }
          if (geojson?.type !== "FeatureCollection" || !Array.isArray(geojson.features)) {
            return jsonResponse({ error: "The route file must be a GeoJSON FeatureCollection." }, 400, headers);
          }
        } else if (!imageSignatureMatches(bytes, contentType)) {
          return jsonResponse({ error: "Image content does not match its declared format." }, 400, headers);
        }

        const installationToken = await createInstallationToken(env);
        const asset = await uploadToInboxRelease(bytes, contentType, details.fileName, installationToken, env, user.id);
        return jsonResponse(asset, 201, headers);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        const status = message.includes("limit") ? 413 :
          message.includes("accepted") || message.includes("must use") ? 415 : 502;
        return jsonResponse({ error: message }, status, headers);
      }
    }

    if (url.pathname === "/cleanup" && request.method === "POST") {
      try {
        const authorization = request.headers.get("Authorization") || "";
        const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
        if (!tokenMatch) return jsonResponse({ error: "GitHub login is required." }, 401, headers);

        const user = await verifyGithubUser(tokenMatch[1]);
        if (!user) return jsonResponse({ error: "GitHub login has expired. Please sign in again." }, 401, headers);
        const rateLimitResponse = await rateLimitUser(env, user.id, headers);
        if (rateLimitResponse) return rateLimitResponse;

        const body = await readLimitedBody(request, MAX_CLEANUP_REQUEST_BYTES);
        let data;
        try {
          data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
        } catch {
          return jsonResponse({ error: "A valid cleanup request is required." }, 400, headers);
        }
        if (!Array.isArray(data?.receipts) || data.receipts.length < 1 || data.receipts.length > 10 ||
            data.receipts.some((receipt) => typeof receipt !== "string")) {
          return jsonResponse({ error: "Between one and ten upload cleanup receipts are required." }, 400, headers);
        }

        const result = await deleteInboxAssets(data.receipts, user.id, env);
        if (result.error) return jsonResponse({ error: result.error }, result.status, headers);
        return jsonResponse({ deleted: result.deleted }, 200, headers);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload cleanup failed.";
        const status = message.includes("limit") ? 413 : 502;
        return jsonResponse({ error: message }, status, headers);
      }
    }

    if (url.pathname === "/labels" && request.method === "POST") {
      try {
        const authorization = request.headers.get("Authorization") || "";
        const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
        if (!tokenMatch) return jsonResponse({ error: "GitHub login is required." }, 401, headers);

        const user = await verifyGithubUser(tokenMatch[1]);
        if (!user) return jsonResponse({ error: "GitHub login has expired. Please sign in again." }, 401, headers);
        const rateLimitResponse = await rateLimitUser(env, user.id, headers);
        if (rateLimitResponse) return rateLimitResponse;

        let data;
        try {
          data = await request.json();
        } catch {
          return jsonResponse({ error: "A valid JSON request is required." }, 400, headers);
        }

        const issueNumber = Number(data.issueNumber);
        const allowedTypes = new Set(["hiking", "walking", "cycling"]);
        const allowedDifficulties = new Set(["easy", "normal", "moderate", "hard"]);
        if (!Number.isSafeInteger(issueNumber) || issueNumber < 1 ||
            !allowedTypes.has(data.type) || !allowedDifficulties.has(data.difficulty)) {
          return jsonResponse({ error: "The issue number, route type, or difficulty is invalid." }, 400, headers);
        }

        const { owner, repo } = repositoryInfo(env);
        const installationToken = await createInstallationToken(env);
        const apiRoot = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
        const githubHeaders = {
          Authorization: `Bearer ${installationToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
          "User-Agent": "openroutes-pwa",
        };

        const issueResponse = await fetch(`${apiRoot}/issues/${issueNumber}`, { headers: githubHeaders });
        if (!issueResponse.ok) {
          return jsonResponse({ error: `Could not verify the submitted issue (${issueResponse.status}).` }, 502, headers);
        }
        const issue = await issueResponse.json();
        if (issue.pull_request || issue.user?.login?.toLowerCase() !== user.login.toLowerCase()) {
          return jsonResponse({ error: "You can only label a route issue that you created." }, 403, headers);
        }
        if (typeof issue.body !== "string" || !/geojson:\s*['"]?\[file\]\(https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/inbox\//i.test(issue.body)) {
          return jsonResponse({ error: "The issue does not look like an OpenRoutes submission." }, 400, headers);
        }

        const labelResponse = await fetch(`${apiRoot}/issues/${issueNumber}/labels`, {
          method: "POST",
          headers: { ...githubHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ labels: [data.type, data.difficulty, "route"] }),
        });
        if (!labelResponse.ok) {
          return jsonResponse({ error: `GitHub could not apply route labels (${labelResponse.status}).` }, 502, headers);
        }

        return jsonResponse({ labels: await labelResponse.json() }, 200, headers);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Label assignment failed.";
        return jsonResponse({ error: message }, 502, headers);
      }
    }

    return jsonResponse({ error: "Not found." }, 404, headers);
  },
};
