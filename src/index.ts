import { serve } from "bun";
import { join } from "path";
import { mkdir, rename, unlink } from "fs/promises";
import index from "./index.html";
import { SQLiteStorage, StorageError } from "./api/storage";
import { TaskManager } from "./api/tasks";
import { MAX_GROUP_IMAGES, type OrderGroup } from "./types";

const UPLOADS_DIR = join(import.meta.dir, "..", "uploads");
const PUBLIC_DIR = join(import.meta.dir, "..", "public");
const NODE_MODULES_DIR = join(import.meta.dir, "..", "node_modules");
const DATA_DIR = join(import.meta.dir, "..", "data");
const PADDLE_MODELS_CACHE = join(DATA_DIR, "paddle-models");
const PADDLE_ORT_CACHE = join(DATA_DIR, "paddle-ort");
const PADDLE_BAKED_DIR = join(import.meta.dir, "..", "paddle-assets");

// Ensure runtime directories exist
await mkdir(UPLOADS_DIR, { recursive: true });
await mkdir(PADDLE_MODELS_CACHE, { recursive: true });
await mkdir(PADDLE_ORT_CACHE, { recursive: true });

async function serveFile(
	filePath: string,
	contentType: string,
	cacheControl: string,
	extraHeaders: Record<string, string> = {},
): Promise<Response> {
	const file = Bun.file(filePath);
	if (!(await file.exists())) {
		return new Response("Not found", { status: 404 });
	}
	return new Response(file, {
		headers: {
			"Content-Type": contentType,
			"Cache-Control": cacheControl,
			...extraHeaders,
		},
	});
}

// ─── PaddleOCR worker + model/runtime proxies ───
const PADDLE_ASSETS_DIR = join(
	NODE_MODULES_DIR,
	"@paddleocr/paddleocr-js/dist/assets",
);
const PADDLE_WORKER_FILE = [
	...new Bun.Glob("worker-entry-*.js").scanSync(PADDLE_ASSETS_DIR),
][0];
if (!PADDLE_WORKER_FILE) {
	throw new Error("No se encontró el worker de @paddleocr/paddleocr-js");
}
const PADDLE_WORKER_PATH = join(PADDLE_ASSETS_DIR, PADDLE_WORKER_FILE);
const PADDLE_WORKER_ETAG = `"${PADDLE_WORKER_FILE}"`;

const PADDLE_MODEL_BASE =
	"https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0";
const PADDLE_MODEL_FILES: Record<string, string> = {
	"PP-OCRv6_tiny_det_onnx_infer.tar": `${PADDLE_MODEL_BASE}/PP-OCRv6_tiny_det_onnx_infer.tar`,
	"PP-OCRv6_tiny_rec_onnx_infer.tar": `${PADDLE_MODEL_BASE}/PP-OCRv6_tiny_rec_onnx_infer.tar`,
};
const PADDLE_ORT_FILES: Record<string, string> = {
	"ort-wasm-simd-threaded.jsep.mjs":
		"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.jsep.mjs",
	"ort-wasm-simd-threaded.jsep.wasm":
		"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.jsep.wasm",
};
const remoteFetchPromises = new Map<string, Promise<string>>();

async function cacheRemoteFile(
	cacheDir: string,
	fileName: string,
	url: string,
): Promise<string> {
	const filePath = join(cacheDir, fileName);
	if (await Bun.file(filePath).exists()) return filePath;

	let pending = remoteFetchPromises.get(filePath);
	if (!pending) {
		pending = (async () => {
			const response = await fetch(url);
			if (!response.ok) {
				throw new Error(`HTTP ${response.status} al descargar ${fileName}`);
			}
			const bytes = new Uint8Array(await response.arrayBuffer());
			const tempPath = `${filePath}.tmp-${crypto.randomUUID()}`;
			await Bun.write(tempPath, bytes);
			await rename(tempPath, filePath);
			return filePath;
		})().finally(() => remoteFetchPromises.delete(filePath));
		remoteFetchPromises.set(filePath, pending);
	}
	return pending;
}

/**
 * Serves a PaddleOCR asset from the baked/local cache, or streams it from
 * upstream immediately while writing a background copy to the data cache.
 * Streaming avoids mobile fetch timeouts caused by waiting for a full
 * upstream buffer first.
 */
async function servePaddleAsset(
	kind: "models" | "ort",
	fileName: string,
	upstreamUrl: string,
	contentType: string,
): Promise<Response> {
	const cacheDir = kind === "models" ? PADDLE_MODELS_CACHE : PADDLE_ORT_CACHE;
	const bakedPath = join(PADDLE_BAKED_DIR, kind, fileName);
	if (await Bun.file(bakedPath).exists()) {
		return serveFile(
			bakedPath,
			contentType,
			"public, max-age=31536000, immutable",
		);
	}
	const cachedPath = join(cacheDir, fileName);
	if (await Bun.file(cachedPath).exists()) {
		return serveFile(
			cachedPath,
			contentType,
			"public, max-age=31536000, immutable",
		);
	}

	let upstream: Response;
	try {
		upstream = await fetch(upstreamUrl);
	} catch (error) {
		console.error(`Error contactando upstream para ${fileName}:`, error);
		return new Response("No se pudo descargar el recurso", { status: 502 });
	}
	if (!upstream.ok || !upstream.body) {
		return new Response("No se pudo descargar el recurso", { status: 502 });
	}

	const [clientBody, cacheBody] = upstream.body.tee();

	// Cache in the background so the client gets bytes immediately and a
	// disconnected client doesn't abort the cache fill.
	void (async () => {
		const tempPath = join(cacheDir, `${fileName}.tmp-${crypto.randomUUID()}`);
		const writer = Bun.file(tempPath).writer({ highWaterMark: 1024 * 1024 });
		try {
			const reader = cacheBody.getReader();
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) await writer.write(value);
			}
			await writer.end();
			await rename(tempPath, cachedPath);
		} catch (error) {
			console.warn(`No se pudo cachear ${fileName}:`, error);
			try {
				await writer.end();
			} catch {
				// Ignore close errors.
			}
			await unlink(tempPath).catch(() => {});
		}
	})();

	const headers = new Headers();
	headers.set("Content-Type", contentType);
	const contentLength = upstream.headers.get("content-length");
	if (contentLength) headers.set("Content-Length", contentLength);
	headers.set("Cache-Control", "public, max-age=31536000, immutable");
	return new Response(clientBody, { status: 200, headers });
}

/** Prefills the local cache in the background after startup. */
function prewarmPaddleAssets() {
	const tasks: Promise<unknown>[] = [
		...Object.entries(PADDLE_MODEL_FILES).map(([file, url]) =>
			cacheRemoteFile(PADDLE_MODELS_CACHE, file, url).catch(() => {}),
		),
		...Object.entries(PADDLE_ORT_FILES).map(([file, url]) =>
			cacheRemoteFile(PADDLE_ORT_CACHE, file, url).catch(() => {}),
		),
	];
	void Promise.allSettled(tasks);
}

const storage = new SQLiteStorage();
const taskManager = new TaskManager(storage);

// ─── Auth ───
const AUTH_PASSWORD = process.env.AUTH_PASSWORD || "honda123";
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomUUID();

async function makeToken(): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(AUTH_SECRET),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode("authenticated"),
	);
	return Buffer.from(sig).toString("hex");
}

const VALID_TOKEN = await makeToken();

function getAuthCookie(req: Request): string | null {
	const cookie = req.headers.get("cookie") || "";
	const match = cookie.match(/(?:^|;\s*)auth=([^\s;]+)/);
	return match ? match[1] ?? null : null;
}

// ─── Rate Limit ───
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_LOGIN_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 60 * 60 * 1000; // 1 hour

function getClientIP(req: Request): string {
	return (
		req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
		req.headers.get("x-real-ip") ||
		"unknown"
	);
}

function checkLoginRateLimit(req: Request): Response | null {
	const ip = getClientIP(req);
	const now = Date.now();
	const entry = loginAttempts.get(ip);

	if (entry && now < entry.resetAt) {
		if (entry.count >= MAX_LOGIN_ATTEMPTS) {
			const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
			return Response.json(
				{ error: "Demasiados intentos. Intenta de nuevo en un momento." },
				{ status: 429, headers: { "Retry-After": String(retryAfter) } },
			);
		}
		entry.count++;
	} else {
		loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
	}

	return null;
}

// ─── Task Manager (imported) ───

function checkAuth(req: Request): Response | null {
	if (getAuthCookie(req) !== VALID_TOKEN) {
		return Response.redirect("/login", 302);
	}
	return null;
}

function extFromMime(mime: string): string {
	const map: Record<string, string> = {
		"image/jpeg": ".jpg",
		"image/png": ".png",
		"image/gif": ".gif",
		"image/webp": ".webp",
		"image/svg+xml": ".svg",
		"image/bmp": ".bmp",
		"image/tiff": ".tiff",
	};
	return map[mime] || ".bin";
}

async function resolveImagePath(imageId: string): Promise<string | null> {
	const glob = new Bun.Glob(`${imageId}.*`);
	for await (const match of glob.scan(UPLOADS_DIR)) {
		return join(UPLOADS_DIR, match);
	}
	return null;
}

const server = serve({
	routes: {
		"/login": index,

		// ─── PWA assets ───
		"/manifest.webmanifest": {
			async GET() {
				return serveFile(
					join(PUBLIC_DIR, "manifest.webmanifest"),
					"application/manifest+json; charset=utf-8",
					"public, max-age=3600",
				);
			},
		},
		"/sw.js": {
			async GET() {
				return serveFile(
					join(PUBLIC_DIR, "sw.js"),
					"application/javascript; charset=utf-8",
					"no-cache, no-store, must-revalidate",
					{ "Service-Worker-Allowed": "/" },
				);
			},
		},
		"/favicon.ico": {
			GET() {
				return new Response(null, { status: 204 });
			},
		},
		"/paddle-worker.js": {
			async GET(req) {
				if (req.headers.get("if-none-match") === PADDLE_WORKER_ETAG) {
					return new Response(null, {
						status: 304,
						headers: {
							ETag: PADDLE_WORKER_ETAG,
							"Cache-Control": "no-cache",
						},
					});
				}
				return serveFile(
					PADDLE_WORKER_PATH,
					"application/javascript; charset=utf-8",
					"no-cache",
					{ ETag: PADDLE_WORKER_ETAG },
				);
			},
		},
		"/paddle/models/:file": {
			async GET(req: Request & { params: { file: string } }) {
				const file = req.params.file;
				const source = PADDLE_MODEL_FILES[file];
				if (!source) return new Response("Not found", { status: 404 });
				return servePaddleAsset("models", file, source, "application/x-tar");
			},
		},
		"/paddle-ort/:file": {
			async GET(req: Request & { params: { file: string } }) {
				const file = req.params.file;
				const source = PADDLE_ORT_FILES[file];
				if (!source) return new Response("Not found", { status: 404 });
				const contentType = file.endsWith(".wasm")
					? "application/wasm"
					: "application/javascript; charset=utf-8";
				return servePaddleAsset("ort", file, source, contentType);
			},
		},
		"/icons/:file": {
			async GET(req: Request & { params: { file: string } }) {
				const name = req.params.file;
				if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
					return new Response("Not found", { status: 404 });
				}
				const contentType = name.endsWith(".svg")
					? "image/svg+xml; charset=utf-8"
					: name.endsWith(".png")
						? "image/png"
						: "application/octet-stream";
				return serveFile(
					join(PUBLIC_DIR, "icons", name),
					contentType,
					"public, max-age=86400",
				);
			},
		},

		"/api/auth/login": {
			async POST(req) {
				const limited = checkLoginRateLimit(req);
				if (limited) return limited;
				const { password } = await req.json();
				if (password !== AUTH_PASSWORD) {
					return Response.json({ error: "Wrong password" }, { status: 401 });
				}
				return new Response(JSON.stringify({ ok: true }), {
					headers: {
						"Content-Type": "application/json",
						"Set-Cookie": `auth=${VALID_TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${2 * 24 * 60 * 60}`,
					},
				});
			},
		},

		"/api/auth/check": {
			GET(req) {
				const authed = getAuthCookie(req) === VALID_TOKEN;
				return Response.json({ authenticated: authed });
			},
		},

		"/api/order-groups": {
			async GET(req) {
				const denied = checkAuth(req);
				if (denied) return denied;
				const groups = await storage.GetOrderGroups();
				return Response.json(groups);
			},
			async POST(req) {
				const denied = checkAuth(req);
				if (denied) return denied;

				let body: Record<string, unknown>;
				try {
					body = (await req.json()) as Record<string, unknown>;
				} catch {
					return Response.json(
						{ error: "Solicitud inválida." },
						{ status: 400 },
					);
				}

				const orderNumber =
					typeof body.orderNumber === "string" ? body.orderNumber.trim() : "";
				if (!orderNumber) {
					return Response.json(
						{ error: "El N° Orden es obligatorio." },
						{ status: 400 },
					);
				}

				const rawImages = Array.isArray(body.images) ? body.images : [];
				if (rawImages.length === 0) {
					return Response.json(
						{ error: "Debes agregar al menos una imagen." },
						{ status: 400 },
					);
				}
				if (rawImages.length > MAX_GROUP_IMAGES) {
					return Response.json(
						{ error: `Máximo ${MAX_GROUP_IMAGES} imágenes por orden.` },
						{ status: 400 },
					);
				}

				const images: OrderGroup["images"] = [];
				for (const raw of rawImages) {
					if (!raw || typeof raw !== "object") {
						return Response.json(
							{ error: "Imagen inválida." },
							{ status: 400 },
						);
					}
					const id =
						"id" in raw && typeof raw.id === "string" ? raw.id.trim() : "";
					if (!id) {
						return Response.json(
							{ error: "Imagen inválida." },
							{ status: 400 },
						);
					}
					const name =
						"name" in raw && typeof raw.name === "string"
							? raw.name.trim()
							: "";
					images.push({
						id,
						name: name || id,
						previewUrl: `/api/image/${id}`,
					});
				}

				if (new Set(images.map((img) => img.id)).size !== images.length) {
					return Response.json(
						{ error: "Las imágenes no pueden repetirse." },
						{ status: 400 },
					);
				}

				const createdAt =
					typeof body.createdAt === "number" &&
					Number.isFinite(body.createdAt)
						? body.createdAt
						: Date.now();

				try {
					const group: OrderGroup = { orderNumber, images, createdAt };
					await storage.SaveOrderGroup(group);
					return Response.json({ ok: true, orderGroup: group }, { status: 201 });
				} catch (error) {
					if (error instanceof StorageError) {
						const status = error.code === "ORDER_GROUP_EXISTS" ? 409 : 400;
						return Response.json({ error: error.message }, { status });
					}
					console.error("Error guardando la orden:", error);
					return Response.json(
						{ error: "No se pudo guardar la orden." },
						{ status: 500 },
					);
				}
			},
		},

		"/api/order-groups/:id": {
			async DELETE(req: Request & { params: { id: string } }) {
				const denied = checkAuth(req);
				if (denied) return denied;
				const orderNumber = decodeURIComponent(req.params.id);
				taskManager.stop(orderNumber);
				const imageIds = await storage.DeleteOrderGroup(orderNumber);
				for (const imageId of imageIds) {
					const imagePath = await resolveImagePath(imageId);
					if (imagePath) {
						await unlink(imagePath).catch(() => {});
					}
				}
				return Response.json({ ok: true });
			},
		},

		"/api/tasks": {
			async GET(req) {
				const denied = checkAuth(req);
				if (denied) return denied;
				return Response.json(taskManager.getAll());
			},
		},

		"/api/tasks/:id": {
			async POST(req) {
				const denied = checkAuth(req);
				if (denied) return denied;
				const orderNumber = decodeURIComponent(req.params.id);
				const groups = await storage.GetOrderGroups();
				const group = groups.find((g) => g.orderNumber === orderNumber);
				if (!group) {
					return new Response("Not found", { status: 404 });
				}

				// Resolve image paths
				const images = [];
				for (const img of group.images) {
					const imagePath = await resolveImagePath(img.id);
					if (imagePath) {
						images.push({ id: img.id, imagePath });
					}
				}
				if (images.length === 0) {
					return Response.json(
						{ error: "No se encontraron imágenes para esta orden." },
						{ status: 400 },
					);
				}

				const task = taskManager.create(orderNumber, images);
				return Response.json(task);
			},
			async DELETE(req) {
				const denied = checkAuth(req);
				if (denied) return denied;
				const orderNumber = decodeURIComponent(req.params.id);
				const stopped = taskManager.stop(orderNumber);
				return Response.json({ ok: stopped });
			},
		},

		"/api/upload": {
			async POST(req) {
				const denied = checkAuth(req);
				if (denied) return denied;
				const formData = await req.formData();
				const files = formData.getAll("images");
				if (files.length > MAX_GROUP_IMAGES) {
					return Response.json(
						{ error: `Máximo ${MAX_GROUP_IMAGES} imágenes por orden.` },
						{ status: 400 },
					);
				}
				const ids: string[] = [];

				for (const file of files) {
					if (file instanceof File) {
						const id = crypto.randomUUID();
						const ext = extFromMime(file.type);
						const filename = `${id}${ext}`;
						await Bun.write(join(UPLOADS_DIR, filename), file);
						ids.push(id);
					}
				}

				return Response.json({ ids });
			},
		},

		"/api/image/:id": {
			async GET(req) {
				const denied = checkAuth(req);
				if (denied) return denied;
				// Find the file by UUID prefix (extension may vary)
				const glob = new Bun.Glob(`${req.params.id}.*`);
				for await (const match of glob.scan(UPLOADS_DIR)) {
					const file = Bun.file(join(UPLOADS_DIR, match));
					return new Response(file);
				}
				return new Response("Not found", { status: 404 });
			},
		},

		"/*": index,
	},

	development: process.env.NODE_ENV !== "production" && {
		hmr: false,
		console: true,
	},
});

// Warm PaddleOCR assets in the background (non-blocking).
prewarmPaddleAssets();

console.log(`🚀 Server running at ${server.url}`);
