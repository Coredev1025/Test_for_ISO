import { describe, it, expect } from "vitest";
import { tokenizeString, trimAndUnwrapQuotes } from "../../../src/utils/dynamicLinking.js";

describe("trimAndUnwrapQuotes", () => {
  it("removes wrapping double quotes", () => {
    expect(trimAndUnwrapQuotes('"hello"')).toBe("hello");
  });
  it("removes wrapping single quotes", () => {
    expect(trimAndUnwrapQuotes("'hello'")).toBe("hello");
  });
  it("leaves unbalanced quotes alone", () => {
    expect(trimAndUnwrapQuotes("'hello\"")).toBe("'hello\"");
  });
  it("trims whitespace", () => {
    expect(trimAndUnwrapQuotes("  hi  ")).toBe("hi");
  });
});

describe("tokenizeString", () => {
  it("splits a 3-part > separated string", () => {
    expect(tokenizeString("a>b>c")).toEqual(["a", "b", "c"]);
  });

  it("decodes HTML entities", () => {
    expect(tokenizeString("a&amp;b>c>d")).toEqual(["a&b", "c", "d"]);
  });

  it("ignores '>' inside quoted segments", () => {
    expect(tokenizeString('"a>b">c>d')).toEqual(["a>b", "c", "d"]);
  });

  it("unwraps quoted token values", () => {
    expect(tokenizeString("'a'>'b'>'c'")).toEqual(["a", "b", "c"]);
  });
});
