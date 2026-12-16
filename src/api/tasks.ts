import { launchBrowser, executeOrder } from "./browser";
import type { SQLiteStorage } from "./storage";

export type OrderStatus = "idle" | "processing" | "complete" | "error";

export interface TaskImageStatus {
	imageId: string;
	status: OrderStatus;
	error?: string;
}

export interface Task {
	/** Order number, which is both the group name and the order name. */
	orderNumber: string;
	status: "queued" | "running" | "done" | "cancelled";
	images: TaskImageStatus[];
	createdAt: number;
}

interface QueuedTask {
	orderNumber: string;
	images: { id: string; imagePath: string }[];
}

export interface TaskManagerDeps {
	launchBrowser?: typeof launchBrowser;
	executeOrder?: typeof executeOrder;
}

export class TaskManager {
	private tasks = new Map<string, Task>();
	private queue: QueuedTask[] = [];
	private processing = false;
	private abortControllers = new Map<string, AbortController>();
	private storage: SQLiteStorage;
	private launchBrowserFn: typeof launchBrowser;
	private executeOrderFn: typeof executeOrder;

	constructor(storage: SQLiteStorage, deps: TaskManagerDeps = {}) {
		this.storage = storage;
		this.launchBrowserFn = deps.launchBrowser ?? launchBrowser;
		this.executeOrderFn = deps.executeOrder ?? executeOrder;
		// Load persisted tasks from the new order group tasks table.
		for (const task of storage.GetTasks()) {
			this.tasks.set(task.orderNumber, task);
		}
	}

	getAll(): Task[] {
		return Array.from(this.tasks.values());
	}

	get(orderNumber: string): Task | undefined {
		return this.tasks.get(orderNumber);
	}

	create(
		orderNumber: string,
		images: { id: string; imagePath: string }[],
	): Task {
		// Don't create duplicate tasks
		const existing = this.tasks.get(orderNumber);
		if (
			existing &&
			(existing.status === "queued" || existing.status === "running")
		) {
			return existing;
		}

		// Preserve image statuses from a previous incomplete run
		const prevImages = existing?.images;

		const task: Task = {
			orderNumber,
			status: "queued",
			images: images.map((img) => {
				const prev = prevImages?.find((o) => o.imageId === img.id);
				return {
					imageId: img.id,
					status:
						prev?.status === "complete"
							? ("complete" as const)
							: ("idle" as const),
				};
			}),
			createdAt: existing?.createdAt ?? Date.now(),
		};

		this.tasks.set(orderNumber, task);
		this.storage.SaveTask(task);
		this.queue.push({ orderNumber, images });
		this.processQueue();
		return task;
	}

	stop(orderNumber: string): boolean {
		const task = this.tasks.get(orderNumber);
		if (!task) return false;

		if (task.status === "queued") {
			task.status = "cancelled";
			this.queue = this.queue.filter((q) => q.orderNumber !== orderNumber);
			this.storage.SaveTask(task);
			return true;
		}

		if (task.status === "running") {
			const controller = this.abortControllers.get(orderNumber);
			if (controller) {
				controller.abort();
			}
			task.status = "cancelled";
			this.storage.SaveTask(task);
			return true;
		}

		return false;
	}

	private async processQueue() {
		if (this.processing) return;
		this.processing = true;

		while (this.queue.length > 0) {
			const queued = this.queue.shift()!;
			const task = this.tasks.get(queued.orderNumber);
			if (!task || task.status === "cancelled") continue;

			const controller = new AbortController();
			this.abortControllers.set(queued.orderNumber, controller);

			task.status = "running";

			// If all images are already complete, skip straight to done
			if (task.images.every((image) => image.status === "complete")) {
				task.status = "done";
				this.storage.SaveTask(task);
				continue;
			}

			this.storage.SaveTask(task);

			let browserCtx: Awaited<ReturnType<typeof launchBrowser>> | undefined;
			try {
				browserCtx = await this.launchBrowserFn();
				const { context } = browserCtx;

				const imageIdByPath = new Map(
					queued.images.map((img) => [img.imagePath, img.id] as const),
				);
				const statusForPath = (imagePath: string) => {
					const imageId = imageIdByPath.get(imagePath);
					return imageId
						? task.images.find((entry) => entry.imageId === imageId)
						: undefined;
				};

				let lastError: unknown;

				for (let attempt = 1; attempt <= 3; attempt++) {
					if (controller.signal.aborted) break;

					const pending = queued.images.filter((img) => {
						const status = task.images.find(
							(entry) => entry.imageId === img.id,
						);
						return status?.status !== "complete";
					});
					if (pending.length === 0) break;

					for (const img of pending) {
						const status = task.images.find(
							(entry) => entry.imageId === img.id,
						);
						if (status) {
							status.status = "processing";
							delete status.error;
						}
					}
					this.storage.SaveTask(task);

					try {
						// All images in the group are sent to the same order
						// number in one browser session.
						await this.executeOrderFn(
							queued.orderNumber,
							context,
							pending.map((img) => img.imagePath),
							{
								signal: controller.signal,
								onImageComplete: (imagePath) => {
									const status = statusForPath(imagePath);
									if (status) {
										status.status = "complete";
										delete status.error;
									}
									this.storage.SaveTask(task);
								},
								onImageError: (imagePath, error) => {
									const status = statusForPath(imagePath);
									if (status) {
										status.status = "error";
										status.error =
											error instanceof Error
												? error.message
												: String(error);
									}
									this.storage.SaveTask(task);
								},
							},
						);
					} catch (err) {
						lastError = err;
						console.error(
							`Task order error (attempt ${attempt}/3):`,
							err,
						);
					}

					const allComplete = queued.images.every((img) => {
						const status = task.images.find(
							(entry) => entry.imageId === img.id,
						);
						return status?.status === "complete";
					});
					if (allComplete) break;
				}

				if (controller.signal.aborted) {
					for (const img of queued.images) {
						const status = task.images.find(
							(entry) => entry.imageId === img.id,
						);
						if (status && status.status !== "complete") {
							status.status = "idle";
							delete status.error;
						}
					}
				} else {
					for (const img of queued.images) {
						const status = task.images.find(
							(entry) => entry.imageId === img.id,
						);
						if (status && status.status !== "complete") {
							status.status = "error";
							if (!status.error) {
								status.error =
									lastError instanceof Error
										? lastError.message
										: lastError
											? String(lastError)
											: "No se pudo subir la imagen.";
							}
						}
					}
				}

				if (task.status === "running") {
					task.status = "done";
				}
			} catch (err) {
				console.error("Browser launch failed:", err);
				if (task.status === "running") {
					task.status = "done";
				}
			} finally {
				this.abortControllers.delete(queued.orderNumber);
				this.storage.SaveTask(task);
				await browserCtx?.browser.close().catch(() => {});
			}
		}

		this.processing = false;
	}
}
