import { Database } from "bun:sqlite";
import { join } from "path";
import { MAX_GROUP_IMAGES, type OrderGroup } from "../types";
import type { Task } from "./tasks";

export interface StorageAdapter {
	SaveOrderGroup(group: OrderGroup): Promise<void>;
	GetOrderGroups(): Promise<Array<OrderGroup>>;
	DeleteOrderGroup(orderNumber: string): Promise<string[]>;
	SaveTask(task: Task): void;
	GetTasks(): Task[];
	DeleteTask(orderNumber: string): void;
}

export class StorageError extends Error {
	constructor(
		public readonly code: "ORDER_GROUP_EXISTS" | "MAX_IMAGES_PER_GROUP" | "INVALID_ORDER_GROUP",
		message: string,
	) {
		super(message);
		this.name = "StorageError";
	}
}

const DB_PATH = join(import.meta.dir, "..", "..", "/data", "data.db");
console.log("Reading DB on path", DB_PATH);

export class SQLiteStorage implements StorageAdapter {
	private db: Database;

	constructor(dbPath: string = DB_PATH) {
		this.db = new Database(dbPath);
		this.db.exec("PRAGMA journal_mode = WAL");
		this.db.exec("PRAGMA foreign_keys = ON");

		// Legacy tables: kept as-is for existing data. The new app never
		// writes to or migrates these tables.
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS invoices (
				numero_factura TEXT PRIMARY KEY,
				created_at INTEGER NOT NULL
			)
		`);

		this.db.exec(`
			CREATE TABLE IF NOT EXISTS images (
				id TEXT PRIMARY KEY,
				numero_factura TEXT NOT NULL,
				name TEXT NOT NULL,
				numero_orden TEXT NOT NULL,
				preview_url TEXT NOT NULL,
				FOREIGN KEY (numero_factura) REFERENCES invoices(numero_factura) ON DELETE CASCADE
			)
		`);

		this.db.exec(`
			CREATE TABLE IF NOT EXISTS tasks (
				factura_id TEXT PRIMARY KEY,
				status TEXT NOT NULL,
				orders TEXT NOT NULL,
				created_at INTEGER NOT NULL
			)
		`);

		// New data model: the order number is both the group name and the
		// order name. Each group can store at most MAX_GROUP_IMAGES images.
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS order_groups (
				order_number TEXT PRIMARY KEY,
				created_at INTEGER NOT NULL
			)
		`);

		this.db.exec(`
			CREATE TABLE IF NOT EXISTS order_group_images (
				id TEXT PRIMARY KEY,
				order_number TEXT NOT NULL,
				name TEXT NOT NULL,
				position INTEGER NOT NULL CHECK (position BETWEEN 1 AND ${MAX_GROUP_IMAGES}),
				created_at INTEGER NOT NULL,
				FOREIGN KEY (order_number) REFERENCES order_groups(order_number) ON DELETE CASCADE,
				UNIQUE (order_number, position)
			)
		`);

		this.db.exec(`
			CREATE TRIGGER IF NOT EXISTS order_group_images_max_count
			BEFORE INSERT ON order_group_images
			WHEN (
				SELECT COUNT(*) FROM order_group_images
				WHERE order_number = NEW.order_number
			) >= ${MAX_GROUP_IMAGES}
			BEGIN
				SELECT RAISE(ABORT, 'MAX_IMAGES_PER_GROUP');
			END
		`);

		this.db.exec(`
			CREATE TABLE IF NOT EXISTS order_group_tasks (
				order_number TEXT PRIMARY KEY,
				status TEXT NOT NULL,
				images TEXT NOT NULL,
				created_at INTEGER NOT NULL
			)
		`);
	}

	async SaveOrderGroup(group: OrderGroup): Promise<void> {
		const orderNumber = group.orderNumber.trim();
		if (!orderNumber) {
			throw new StorageError(
				"INVALID_ORDER_GROUP",
				"El N° Orden es obligatorio.",
			);
		}
		if (group.images.length === 0) {
			throw new StorageError(
				"INVALID_ORDER_GROUP",
				"Debes agregar al menos una imagen.",
			);
		}
		if (group.images.length > MAX_GROUP_IMAGES) {
			throw new StorageError(
				"MAX_IMAGES_PER_GROUP",
				`Máximo ${MAX_GROUP_IMAGES} imágenes por orden.`,
			);
		}

		const existing = this.db
			.query("SELECT 1 FROM order_groups WHERE order_number = ?")
			.get(orderNumber);
		if (existing) {
			throw new StorageError(
				"ORDER_GROUP_EXISTS",
				`Ya existe una orden con el número ${orderNumber}.`,
			);
		}

		const insertGroup = this.db.prepare(
			"INSERT INTO order_groups (order_number, created_at) VALUES (?, ?)",
		);
		const insertImage = this.db.prepare(
			"INSERT INTO order_group_images (id, order_number, name, position, created_at) VALUES (?, ?, ?, ?, ?)",
		);

		const transaction = this.db.transaction((value: OrderGroup) => {
			const createdAt = Number.isFinite(value.createdAt)
				? value.createdAt
				: Date.now();
			insertGroup.run(orderNumber, createdAt);
			value.images.forEach((img, index) => {
				insertImage.run(
					img.id,
					orderNumber,
					img.name,
					index + 1,
					createdAt,
				);
			});
		});

		try {
			transaction(group);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (message.includes("MAX_IMAGES_PER_GROUP")) {
				throw new StorageError(
					"MAX_IMAGES_PER_GROUP",
					`Máximo ${MAX_GROUP_IMAGES} imágenes por orden.`,
				);
			}
			if (message.includes("UNIQUE constraint failed")) {
				throw new StorageError(
					"INVALID_ORDER_GROUP",
					`Ya existe una orden con el número ${orderNumber}.`,
				);
			}
			throw error;
		}
	}

	async GetOrderGroups(): Promise<Array<OrderGroup>> {
		const groups = this.db
			.query(
				"SELECT order_number, created_at FROM order_groups ORDER BY created_at DESC",
			)
			.all() as Array<{ order_number: string; created_at: number }>;

		const imageQuery = this.db.prepare(
			"SELECT id, name FROM order_group_images WHERE order_number = ? ORDER BY position ASC",
		);

		return groups.map((row) => {
			const images = imageQuery.all(row.order_number) as Array<{
				id: string;
				name: string;
			}>;

			return {
				orderNumber: row.order_number,
				createdAt: row.created_at,
				images: images.map((img) => ({
					id: img.id,
					name: img.name,
					previewUrl: `/api/image/${img.id}`,
				})),
			};
		});
	}

	async DeleteOrderGroup(orderNumber: string): Promise<string[]> {
		const imageRows = this.db
			.query("SELECT id FROM order_group_images WHERE order_number = ?")
			.all(orderNumber) as Array<{ id: string }>;

		const transaction = this.db.transaction((value: string) => {
			this.db.run("DELETE FROM order_group_images WHERE order_number = ?", [
				value,
			]);
			this.db.run("DELETE FROM order_group_tasks WHERE order_number = ?", [
				value,
			]);
			this.db.run("DELETE FROM order_groups WHERE order_number = ?", [value]);
		});
		transaction(orderNumber);

		return imageRows.map((row) => row.id);
	}

	SaveTask(task: Task): void {
		this.db.run(
			`INSERT OR REPLACE INTO order_group_tasks (order_number, status, images, created_at)
			 VALUES (?, ?, ?, ?)`,
			[
				task.orderNumber,
				task.status,
				JSON.stringify(task.images),
				task.createdAt,
			],
		);
	}

	GetTasks(): Task[] {
		const rows = this.db
			.query(
				"SELECT order_number, status, images, created_at FROM order_group_tasks ORDER BY created_at DESC",
			)
			.all() as Array<{
			order_number: string;
			status: string;
			images: string;
			created_at: number;
		}>;

		return rows.map((row) => ({
			orderNumber: row.order_number,
			status: row.status as Task["status"],
			images: JSON.parse(row.images) as Task["images"],
			createdAt: row.created_at,
		}));
	}

	DeleteTask(orderNumber: string): void {
		this.db.run("DELETE FROM order_group_tasks WHERE order_number = ?", [
			orderNumber,
		]);
	}
}
