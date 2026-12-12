import { describe, expect, it } from "vitest";
import { canonicalJson } from "../src/integrity/canonical.js";

describe("canonical JSON", () => {
  it("orders object keys deterministically at every level", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      '{"a":{"c":3,"d":2},"b":1}',
    );
    expect(canonicalJson({ a: { c: 3, d: 2 }, b: 1 })).toBe(
      canonicalJson({ b: 1, a: { d: 2, c: 3 } }),
    );
  });

  it("keeps array order", () => {
    expect(canonicalJson([3, 1, 2])).toBe("[3,1,2]");
  });

  it("refuses a non-finite number", () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJson([Number.POSITIVE_INFINITY])).toThrow(TypeError);
    expect(() => canonicalJson(Number.NEGATIVE_INFINITY)).toThrow(TypeError);
  });

  it("normalizes negative zero", () => {
    expect(canonicalJson(-0)).toBe("0");
  });

  it("refuses a missing object value", () => {
    expect(() => canonicalJson({ a: undefined } as never)).toThrow(TypeError);
  });

  it("serializes strings with JSON escaping", () => {
    expect(canonicalJson({ 'a"b': "c\nd" })).toBe('{"a\\"b":"c\\nd"}');
  });
});
