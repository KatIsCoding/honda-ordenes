import { describe, expect, test } from "bun:test";
import { parseOrderNumber } from "./orderNumber";
import {
  fitContain,
  normalizedCropFromCoverVideo,
  normalizedCropFromStage,
} from "./camera";

describe("parseOrderNumber", () => {
  test("extracts a clean 6-digit order number", () => {
    expect(parseOrderNumber("872128")).toBe("872128");
  });

  test("extracts the digits after the N° Orden label", () => {
    expect(parseOrderNumber("N° Orden 872128")).toBe("872128");
    expect(parseOrderNumber("N° Orden\n872128")).toBe("872128");
  });

  test("ignores single-digit noise from the label", () => {
    expect(parseOrderNumber("0 872128")).toBe("872128");
    expect(parseOrderNumber("N0 Orden\n872128")).toBe("872128");
  });

  test("prefers the 6-digit run over longer noise", () => {
    expect(parseOrderNumber("1234567 755451")).toBe("755451");
  });

  test("returns empty string for text without a usable number", () => {
    expect(parseOrderNumber("")).toBe("");
    expect(parseOrderNumber("N° Orden")).toBe("");
    expect(parseOrderNumber("12")).toBe("");
  });

  test("joins numbers split by spaces", () => {
    expect(parseOrderNumber("872 128")).toBe("872128");
  });

  test("strips a spurious leading zero from label noise", () => {
    expect(parseOrderNumber("0872128")).toBe("872128");
  });
});

describe("normalizedCropFromCoverVideo", () => {
  const container = { left: 0, top: 0, width: 390, height: 844 };
  const guide = { left: 35, top: 300, width: 320, height: 84 };

  test("maps the guide to video coordinates for a landscape stream", () => {
    // 1920x1080 stream cover-fitted into 390x844 (scaled to height, cropped horizontally)
    const rect = normalizedCropFromCoverVideo(
      guide,
      container,
      1920,
      1080,
    );
    expect(rect).not.toBeNull();
    const scale = 844 / 1080;
    const displayWidth = 1920 * scale;
    const offsetX = (390 - displayWidth) / 2;
    expect(rect!.x).toBeCloseTo((35 - offsetX) / displayWidth, 5);
    expect(rect!.y).toBeCloseTo(300 / 844, 5);
    expect(rect!.w).toBeCloseTo(320 / displayWidth, 5);
    expect(rect!.h).toBeCloseTo(84 / 844, 5);
  });

  test("maps the guide to video coordinates for a portrait stream", () => {
    // 1080x1920 stream cover-fitted into 390x844
    const rect = normalizedCropFromCoverVideo(
      guide,
      container,
      1080,
      1920,
    );
    expect(rect).not.toBeNull();
    const scale = Math.max(390 / 1080, 844 / 1920);
    const displayWidth = 1080 * scale;
    const displayHeight = 1920 * scale;
    const offsetX = (390 - displayWidth) / 2;
    const offsetY = (844 - displayHeight) / 2;
    expect(rect!.x).toBeCloseTo((35 - offsetX) / displayWidth, 5);
    expect(rect!.y).toBeCloseTo((300 - offsetY) / displayHeight, 5);
    expect(rect!.w).toBeCloseTo(320 / displayWidth, 5);
    expect(rect!.h).toBeCloseTo(84 / displayHeight, 5);
  });

  test("returns null when video dimensions are not ready", () => {
    expect(normalizedCropFromCoverVideo(guide, container, 0, 0)).toBeNull();
  });
});

describe("normalizedCropFromStage", () => {
  const container = { left: 0, top: 0, width: 400, height: 800 };
  const guide = { left: 40, top: 300, width: 320, height: 84 };

  test("maps the guide when an image is contain-fitted and zoomed", () => {
    // 2000x1000 image in 400x800 container => contain 400x200 centered vertically
    const fit = fitContain(400, 800, 2000, 1000);
    expect(fit.baseWidth).toBeCloseTo(400, 5);
    expect(fit.baseHeight).toBeCloseTo(200, 5);

    const transform = {
      imageWidth: 2000,
      imageHeight: 1000,
      baseWidth: fit.baseWidth,
      baseHeight: fit.baseHeight,
      tx: 0,
      ty: 50, // image center moved to y=450
      zoom: 2, // drawn size 800x400, spanning y: 250..650
    };

    const result = normalizedCropFromStage(guide, container, transform);
    // Drawn image spans x: -200..600 (center x=200, width 800)
    // and y: 250..650 (center y=450, height 400)
    expect(result.rect).not.toBeNull();
    expect(result.inside).toBe(true);
    expect(result.rect!.x).toBeCloseTo((40 - (200 - 400)) / 800, 5);
    expect(result.rect!.y).toBeCloseTo((300 - (450 - 200)) / 400, 5);
    expect(result.rect!.w).toBeCloseTo(320 / 800, 5);
    expect(result.rect!.h).toBeCloseTo(84 / 400, 5);
  });

  test("flags a guide that extends outside the image", () => {
    const transform = {
      imageWidth: 1000,
      imageHeight: 1000,
      baseWidth: 400,
      baseHeight: 400,
      tx: 0,
      ty: 0,
      zoom: 1,
    };
    // Image spans y: 200..600; guide at y 300..384 is inside.
    const inside = normalizedCropFromStage(guide, container, transform);
    expect(inside.inside).toBe(true);

    const movedTransform = { ...transform, ty: -400 };
    // Image now spans y: -200..200; guide is outside.
    const outside = normalizedCropFromStage(guide, container, movedTransform);
    expect(outside.inside).toBe(false);
  });
});
