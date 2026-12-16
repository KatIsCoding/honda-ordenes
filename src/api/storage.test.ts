import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { SQLiteStorage, StorageError } from "./storage";
import type { OrderGroup } from "../types";

const tempDirs: string[] = [];

async function makeStorage(): Promise<{ storage: SQLiteStorage; dbPath: string }> {
  const dir = await mkdtemp(join(tmpdir(), "honda-storage-"));
  tempDirs.push(dir);
  const dbPath = join(dir, "test.db");
  return { storage: new SQLiteStorage(dbPath), dbPath };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function makeGroup(
  orderNumber: string,
  imageCount = 1,
): OrderGroup {
  return {
    orderNumber,
    createdAt: 1000,
    images: Array.from({ length: imageCount }, (_, index) => ({
      id: `img-${orderNumber}-${index + 1}`,
      name: `orden-${index + 1}.jpg`,
      previewUrl: `/api/image/img-${orderNumber}-${index + 1}`,
    })),
  };
}

describe("SQLiteStorage order groups", () => {
  test("saves and reads a group where the order number is the group name", async () => {
    const { storage } = await makeStorage();
    await storage.SaveOrderGroup(makeGroup("872128", 2));

    const groups = await storage.GetOrderGroups();
    expect(groups).toEqual([
      {
        orderNumber: "872128",
        createdAt: 1000,
        images: [
          {
            id: "img-872128-1",
            name: "orden-1.jpg",
            previewUrl: "/api/image/img-872128-1",
          },
          {
            id: "img-872128-2",
            name: "orden-2.jpg",
            previewUrl: "/api/image/img-872128-2",
          },
        ],
      },
    ]);
  });

  test("rejects more than 2 images per group", async () => {
    const { storage } = await makeStorage();
    try {
      await storage.SaveOrderGroup(makeGroup("872128", 3));
      throw new Error("expected SaveOrderGroup to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(StorageError);
      expect((error as StorageError).code).toBe("MAX_IMAGES_PER_GROUP");
    }
    expect(await storage.GetOrderGroups()).toEqual([]);
  });

  test("rejects empty groups and duplicate order numbers", async () => {
    const { storage } = await makeStorage();
    await expect(storage.SaveOrderGroup(makeGroup("872128", 0))).rejects.toThrow(
      StorageError,
    );

    await storage.SaveOrderGroup(makeGroup("872128", 1));
    try {
      await storage.SaveOrderGroup(makeGroup("872128", 1));
      throw new Error("expected duplicate SaveOrderGroup to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(StorageError);
      expect((error as StorageError).code).toBe("ORDER_GROUP_EXISTS");
    }
  });

  test("deletes only the new group rows and leaves legacy tables untouched", async () => {
    const { storage, dbPath } = await makeStorage();
    const legacyDb = new Database(dbPath);
    legacyDb.run(
      "INSERT INTO invoices (numero_factura, created_at) VALUES (?, ?)",
      ["LEGACY-1", 123],
    );
    legacyDb.run(
      "INSERT INTO images (id, numero_factura, name, numero_orden, preview_url) VALUES (?, ?, ?, ?, ?)",
      ["legacy-img", "LEGACY-1", "legacy.jpg", "999999", "/api/image/legacy-img"],
    );
    legacyDb.run(
      "INSERT INTO tasks (factura_id, status, orders, created_at) VALUES (?, ?, ?, ?)",
      ["LEGACY-1", "done", "[]", 123],
    );

    await storage.SaveOrderGroup(makeGroup("872128", 2));
    const deletedIds = await storage.DeleteOrderGroup("872128");
    expect(deletedIds).toEqual(["img-872128-1", "img-872128-2"]);
    expect(await storage.GetOrderGroups()).toEqual([]);

    expect(
      legacyDb.query("SELECT numero_factura FROM invoices").all(),
    ).toEqual([{ numero_factura: "LEGACY-1" }]);
    expect(
      legacyDb
        .query("SELECT id, numero_orden FROM images")
        .all(),
    ).toEqual([{ id: "legacy-img", numero_orden: "999999" }]);
    expect(
      legacyDb.query("SELECT factura_id FROM tasks").all(),
    ).toEqual([{ factura_id: "LEGACY-1" }]);
    legacyDb.close();
  });

  test("persists new tasks separately from legacy tasks", async () => {
    const { storage, dbPath } = await makeStorage();
    await storage.SaveOrderGroup(makeGroup("872128", 1));
    const legacyDb = new Database(dbPath);
    legacyDb.run(
      "INSERT INTO tasks (factura_id, status, orders, created_at) VALUES (?, ?, ?, ?)",
      ["LEGACY-TASK", "done", "[]", 50],
    );

    storage.SaveTask({
      orderNumber: "872128",
      status: "queued",
      images: [{ imageId: "img-872128-1", status: "idle" }],
      createdAt: 2000,
    });
    expect(storage.GetTasks()).toEqual([
      {
        orderNumber: "872128",
        status: "queued",
        images: [{ imageId: "img-872128-1", status: "idle" }],
        createdAt: 2000,
      },
    ]);

    storage.DeleteTask("872128");
    expect(storage.GetTasks()).toEqual([]);
    expect(
      legacyDb.query("SELECT factura_id FROM tasks").all(),
    ).toEqual([{ factura_id: "LEGACY-TASK" }]);
    legacyDb.close();
  });
});
