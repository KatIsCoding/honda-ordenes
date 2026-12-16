import { chromium, type BrowserContext, type Page } from "playwright";

export async function launchBrowser(url?: string) {
	const browser = await chromium.launch({ headless: true });
	const context = await browser.newContext({
		ignoreHTTPSErrors: true,
	});
	const page = await context.newPage();
	if (url) await page.goto(url);
	return { context, page, browser };
}

export interface ExecuteOrderHooks {
	signal?: AbortSignal;
	/** Called when an image is confirmed attached to the order. */
	onImageComplete?: (imagePath: string) => void;
	/** Called when an image could not be uploaded or verified. */
	onImageError?: (imagePath: string, error: unknown) => void;
}

/**
 * Uploads every image in a group to the same order number.
 *
 * The order page is opened and logged into once, then each image is submitted
 * to that order one at a time (APEX accepts one file per GUARDAR submit).
 * Already-attached images are detected by filename and skipped, so retries are
 * idempotent and a partially completed group can be resumed.
 */
export async function executeOrder(
	orderNumber: string,
	browser: BrowserContext,
	imagePaths: string[],
	hooks: ExecuteOrderHooks = {},
) {
	const t = (label: string, since: number) =>
		console.debug(`[${orderNumber}] ${label} — ${Date.now() - since}ms`);

	if (imagePaths.length === 0) return;

	const page: Page = await browser.newPage();
	const orderUrl = `https://sistemas.corp.cr:8443/ords/f?p=133:36:3927756649160:::36:P36_ORDEN:${orderNumber}`;
	const failures: unknown[] = [];

	// Filenames of the photos APEX has stored for this order.
	// This returns instantly (empty array) on orders without photos.
	const attachedPhotos = () =>
		page
			.locator('input[name="f04"]')
			.evaluateAll((elements) =>
				elements.map((el) => (el as HTMLInputElement).value).filter(Boolean),
			);

	const recoverOrderPage = async (orderPageUrl: string) => {
		try {
			if (page.url() !== orderPageUrl) {
				await page.goto(orderPageUrl);
			}
			await page.waitForSelector("#P36_FOTO_input");
		} catch (error) {
			console.error(`[${orderNumber}] no se pudo recuperar la orden:`, error);
		}
	};

	try {
		let ts = Date.now();

		await page.goto(orderUrl);
		t("goto", ts); ts = Date.now();

		await page.waitForLoadState("networkidle");
		t("waitForLoadState(networkidle) after goto", ts); ts = Date.now();

		// Log in once for the whole group. If APEX is already authenticated in
		// this context, it goes straight to the order form.
		await page.waitForSelector("#P101_USERNAME, #P36_FOTO_input");
		if (
			await page
				.locator("#P101_USERNAME")
				.isVisible()
				.catch(() => false)
		) {
			await page.type("#P101_USERNAME", "TAL-10");
			await page.type("#P101_PASSWORD", "VA1");
			await page.click("#P101_LOGIN");
			t("login form submit", ts); ts = Date.now();
		}

		await page.waitForSelector("#P36_FOTO_input");
		const orderPageUrl = page.url();
		t("waitForSelector(#P36_FOTO_input) after login", ts); ts = Date.now();

		let existingPhotos = await attachedPhotos();
		t("existing photo check", ts); ts = Date.now();

		for (const imagePath of imagePaths) {
			if (hooks.signal?.aborted) break;

			const imageFileName = imagePath.split("/").pop() ?? "";

			// Skip upload if this image is already attached to the order
			if (existingPhotos.includes(imageFileName)) {
				console.info(
					`[${orderNumber}] image ${imageFileName} already attached, skipping`,
				);
				hooks.onImageComplete?.(imagePath);
				continue;
			}

			try {
				ts = Date.now();
				await page.locator("#P36_FOTO_input").setInputFiles(imagePath);
				t(`setInputFiles ${imageFileName}`, ts); ts = Date.now();

				await Promise.all([
					page.waitForNavigation({ waitUntil: "load" }),
					page.evaluate("apex.submit({request: 'GUARDAR'})"),
				]);
				t("apex.submit", ts); ts = Date.now();

				// The confirmation dialog is not a reliable success signal: on
				// some orders it never shows up and waiting for it burns the
				// full 30s timeout. Reload the order and check the photo really
				// was persisted.
				const resultPage = (
					await page.locator("body").innerText().catch(() => "")
				)
					.replace(/\s+/g, " ")
					.trim()
					.slice(0, 300);

				await page.goto(orderPageUrl);
				await page.waitForSelector("#P36_FOTO_input");
				const savedPhotos = await attachedPhotos();
				t("verify saved photo", ts);

				if (!savedPhotos.includes(imageFileName)) {
					throw new Error(
						`Photo "${imageFileName}" was not saved for order ${orderNumber}. ` +
							`Attached: ${savedPhotos.join(", ") || "none"}. ` +
							`Result page: ${resultPage}`,
					);
				}

				existingPhotos = savedPhotos;
				hooks.onImageComplete?.(imagePath);
			} catch (error) {
				console.error(
					`[${orderNumber}] image upload failed (${imageFileName}):`,
					error,
				);
				failures.push(error);
				hooks.onImageError?.(imagePath, error);
				// Return to the order form so the remaining images can still be
				// attempted in this same browser session.
				await recoverOrderPage(orderPageUrl);
			}
		}
	} finally {
		await page.close();
	}

	if (failures.length > 0) {
		throw failures[0];
	}
}
