import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { SQLiteStorage } from "./storage";
import { TaskManager, type TaskManagerDeps } from "./tasks";

const tempDirs: string[] = [];

async function makeStorage(): Promise<SQLiteStorage> {
  const dir = await mkdtemp(join(tmpdir(), "honda-tasks-"));
  tempDirs.push(dir);
  return new SQLiteStorage(join(dir, "test.db"));
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 1000,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for task");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function makeFakeDeps(
  execute: (
    orderNumber: string,
    browser: unknown,
    imagePaths: string[],
    hooks?: {
      onImageComplete?: (imagePath: string) => void;
      onImageError?: (imagePath: string, error: unknown) => void;
    },
  ) => Promise<void>,
) {
  const state = { closed: false };
  const browser = { close: async () => { state.closed = true; } };
  const context = { name: "fake-context" };
  const launch = (async () => ({
    browser,
    context,
    page: {},
  })) as unknown as NonNullable<TaskManagerDeps["launchBrowser"]>;
  const executeOrderFn = (async (
    orderNumber: string,
    browserContext: unknown,
    imagePaths: string[],
    hooks?: Parameters<typeof execute>[3],
  ) => {
    await execute(orderNumber, browserContext, imagePaths, hooks);
  }) as unknown as NonNullable<TaskManagerDeps["executeOrder"]>;
  return { state, browser, context, launch, executeOrder: executeOrderFn };
}

describe("TaskManager executor", () => {
  test("sends every image in a group to the same order in one executor call", async () => {
    const storage = await makeStorage();
    const calls: {
      orderNumber: string;
      browserContext: unknown;
      imagePaths: string[];
    }[] = [];
    const deps = makeFakeDeps(async (orderNumber, browserContext, imagePaths, hooks) => {
      calls.push({ orderNumber, browserContext, imagePaths });
      for (const path of imagePaths) hooks?.onImageComplete?.(path);
    });
    const manager = new TaskManager(storage, {
      launchBrowser: deps.launch,
      executeOrder: deps.executeOrder,
    });

    manager.create("872128", [
      { id: "img-1", imagePath: "/uploads/img-1.jpg" },
      { id: "img-2", imagePath: "/uploads/img-2.jpg" },
    ]);

    await waitFor(
      () => manager.get("872128")?.status === "done" && deps.state.closed,
    );

    expect(calls).toEqual([
      {
        orderNumber: "872128",
        browserContext: deps.context,
        imagePaths: ["/uploads/img-1.jpg", "/uploads/img-2.jpg"],
      },
    ]);
    expect(manager.get("872128")?.images).toEqual([
      { imageId: "img-1", status: "complete" },
      { imageId: "img-2", status: "complete" },
    ]);
    expect(storage.GetTasks()[0]?.images).toEqual([
      { imageId: "img-1", status: "complete" },
      { imageId: "img-2", status: "complete" },
    ]);
  });

  test("retries only the failed image while keeping completed ones", async () => {
    const storage = await makeStorage();
    const calls: string[][] = [];
    let firstAttempt = true;
    const deps = makeFakeDeps(async (_orderNumber, _context, imagePaths, hooks) => {
      calls.push([...imagePaths]);
      if (firstAttempt) {
        firstAttempt = false;
        hooks?.onImageError?.(imagePaths[0]!, new Error("upload failed"));
        hooks?.onImageComplete?.(imagePaths[1]!);
        throw new Error("upload failed");
      }
      hooks?.onImageComplete?.(imagePaths[0]!);
    });
    const manager = new TaskManager(storage, {
      launchBrowser: deps.launch,
      executeOrder: deps.executeOrder,
    });

    manager.create("872128", [
      { id: "img-1", imagePath: "/uploads/img-1.jpg" },
      { id: "img-2", imagePath: "/uploads/img-2.jpg" },
    ]);

    await waitFor(
      () => manager.get("872128")?.status === "done" && deps.state.closed,
    );

    expect(calls).toEqual([
      ["/uploads/img-1.jpg", "/uploads/img-2.jpg"],
      ["/uploads/img-1.jpg"],
    ]);
    expect(manager.get("872128")?.images).toEqual([
      { imageId: "img-1", status: "complete" },
      { imageId: "img-2", status: "complete" },
    ]);
  });
});
