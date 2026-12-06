const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const GITHUB_API_VERSION = "2022-11-28";
const ALLOWED_ORIGINS = new Set([
  "https://yougikou.github.io",
  "http://localhost:8081",
  "http://127.0.0.1:8081",
]);

const IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

function corsHeaders(origin) {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }

  return headers;
}

function jsonResponse(body, status, headers) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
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

function repositoryInfo(env) {
  const owner = env.GITHUB_REPO_OWNER;
  const repo = env.GITHUB_REPO_NAME;
  if (!owner || !repo) throw new Error("GitHub repository is not configured on the Worker.");
  return { owner, repo };
}

async function getOrCreateInboxRelease(token, env) {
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

  const existing = await getRelease();
  if (existing) return existing;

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
  const afterCreate = await getRelease();
  if (afterCreate) return afterCreate;

  throw new Error(`Could not create the inbox Release (${createResponse.status}).`);
}

async function readLimitedBody(request) {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
    throw new Error("File exceeds the 25 MB upload limit.");
  }

  if (!request.body) throw new Error("Upload body is empty.");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_UPLOAD_BYTES) {
      await reader.cancel();
      throw new Error("File exceeds the 25 MB upload limit.");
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

async function uploadToInboxRelease(bytes, contentType, fileName, token, env) {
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
  return { url: asset.browser_download_url, name: asset.name };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const headers = corsHeaders(origin);

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: "Origin is not allowed." }, 403, headers);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    if (url.pathname === "/exchange-token" && request.method === "POST") {
      try {
        const { code } = await request.json();
        if (typeof code !== "string" || !code) {
          return jsonResponse({ error: "GitHub authorization code is required." }, 400, headers);
        }

        const response = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            client_id: env.GITHUB_CLIENT_ID,
            client_secret: env.GITHUB_CLIENT_SECRET,
            code,
          }),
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
        const asset = await uploadToInboxRelease(bytes, contentType, details.fileName, installationToken, env);
        return jsonResponse(asset, 201, headers);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        const status = message.includes("25 MB") ? 413 :
          message.includes("accepted") || message.includes("must use") ? 415 : 502;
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
