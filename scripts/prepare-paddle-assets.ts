#!/usr/bin/env bun
/**
 * Downloads the PaddleOCR models + ONNX Runtime WASM into `paddle-assets/`
 * so the server can serve them locally without any upstream proxy latency.
 * Used at Docker image build time (and optional for local production setups).
 */
import { mkdir, rename, unlink } from "fs/promises";
import { join } from "path";

const root = join(import.meta.dir, "..");
const outputDir = join(root, "paddle-assets");

const ASSETS: { kind: "models" | "ort"; file: string; url: string }[] = [
	{
		kind: "models",
		file: "PP-OCRv6_tiny_det_onnx_infer.tar",
		url: "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_tiny_det_onnx_infer.tar",
	},
	{
		kind: "models",
		file: "PP-OCRv6_tiny_rec_onnx_infer.tar",
		url: "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_tiny_rec_onnx_infer.tar",
	},
	{
		kind: "ort",
		file: "ort-wasm-simd-threaded.jsep.mjs",
		url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.jsep.mjs",
	},
	{
		kind: "ort",
		file: "ort-wasm-simd-threaded.jsep.wasm",
		url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/ort-wasm-simd-threaded.jsep.wasm",
	},
];

for (const asset of ASSETS) {
	const dir = join(outputDir, asset.kind);
	await mkdir(dir, { recursive: true });
	const dest = join(dir, asset.file);
	const existing = Bun.file(dest);
	if ((await existing.exists()) && existing.size > 0) {
		console.log(`↷ ${asset.kind}/${asset.file} ya existe`);
		continue;
	}

	console.log(`↓ ${asset.kind}/${asset.file}`);
	const response = await fetch(asset.url);
	if (!response.ok) {
		throw new Error(
			`No se pudo descargar ${asset.file}: HTTP ${response.status}`,
		);
	}
	const temp = `${dest}.tmp-${crypto.randomUUID()}`;
	try {
		await Bun.write(temp, new Uint8Array(await response.arrayBuffer()));
		await rename(temp, dest);
	} catch (error) {
		await unlink(temp).catch(() => {});
		throw error;
	}
	const size = Bun.file(dest).size;
	console.log(`✓ ${asset.kind}/${asset.file} (${(size / 1e6).toFixed(1)} MB)`);
}

console.log("✅ PaddleOCR assets listos en paddle-assets/");
