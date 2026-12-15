import { describe, expect, test } from "bun:test";
import {
  extractOrderNumberFromText,
  stripOrderLabel,
} from "./orderBox";
import {
  DOCUMENT_ASPECT,
  ORDER_BOX_ASPECT,
  ORDER_BOX_POINTER_PERCENT,
} from "./guide";

describe("stripOrderLabel", () => {
  test("removes common N° Orden label variants", () => {
    expect(stripOrderLabel("N° Orden 872128")).toBe("872128");
    expect(stripOrderLabel("Nº Orden: 755451")).toBe("755451");
    expect(stripOrderLabel("No. Orden 755451")).toBe("755451");
    expect(stripOrderLabel("N Orden 872128")).toBe("872128");
    expect(stripOrderLabel("Número de Orden 872128")).toBe("872128");
    expect(stripOrderLabel("Orden N° 872128")).toBe("872128");
    expect(stripOrderLabel("N°Orden 872128")).toBe("872128");
  });

  test("leaves plain digits untouched", () => {
    expect(stripOrderLabel("872128")).toBe("872128");
  });
});

describe("extractOrderNumberFromText", () => {
  test("extracts from plain OCR lines and strips the label", () => {
    expect(extractOrderNumberFromText("N° Orden 872128")).toBe("872128");
    expect(extractOrderNumberFromText("N° Orden\n755451")).toBe("755451");
    expect(extractOrderNumberFromText("872128")).toBe("872128");
    expect(extractOrderNumberFromText("N° Orden")).toBe("");
  });

  test("joins digits split by spaces", () => {
    expect(extractOrderNumberFromText("N° Orden 872 128")).toBe("872128");
  });

  test("prefers a 6-digit candidate over longer noise", () => {
    expect(extractOrderNumberFromText("N° Orden 1234567 872128")).toBe(
      "872128",
    );
  });

  test("strips a spurious leading zero from label noise", () => {
    expect(extractOrderNumberFromText("0872128")).toBe("872128");
  });

  test("returns empty when no number is present", () => {
    expect(extractOrderNumberFromText("")).toBe("");
    expect(extractOrderNumberFromText("N° Orden")).toBe("");
  });
});

describe("document guide geometry", () => {
  test("pointer box keeps the N° Orden aspect ratio inside the document frame", () => {
    const frameWidth = 327.6;
    const frameHeight = frameWidth / DOCUMENT_ASPECT;
    const pointerWidth = (ORDER_BOX_POINTER_PERCENT.width / 100) * frameWidth;
    const pointerHeight = (ORDER_BOX_POINTER_PERCENT.height / 100) * frameHeight;
    expect(pointerWidth / pointerHeight).toBeCloseTo(ORDER_BOX_ASPECT, 4);
  });

  test("pointer box lies inside the document frame", () => {
    expect(ORDER_BOX_POINTER_PERCENT.left).toBeGreaterThan(0);
    expect(ORDER_BOX_POINTER_PERCENT.top).toBeGreaterThan(0);
    expect(
      ORDER_BOX_POINTER_PERCENT.left + ORDER_BOX_POINTER_PERCENT.width,
    ).toBeLessThan(100);
    expect(
      ORDER_BOX_POINTER_PERCENT.top + ORDER_BOX_POINTER_PERCENT.height,
    ).toBeLessThan(100);
  });
});
