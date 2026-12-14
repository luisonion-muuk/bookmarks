import { describe, expect, it } from "vitest";
import { matchesSearch } from "./search";

const bm = (title: string, url = "https://example.com/x", tags: string[] = []) => ({ title, url, tags });

describe("matchesSearch (D26: the server's search rules)", () => {
  it("ignores ASCII case on both sides", () => {
    expect(matchesSearch(bm("React hooks guide"), "REACT")).toBe(true);
    expect(matchesSearch(bm("REACT HOOKS"), "react")).toBe(true);
    expect(matchesSearch(bm("React hooks guide"), "ReAcT")).toBe(true);
  });

  it("does not fold non-ASCII case", () => {
    expect(matchesSearch(bm("École notes"), "école")).toBe(false);
    expect(matchesSearch(bm("école notes"), "École")).toBe(false);
    expect(matchesSearch(bm("École notes"), "École")).toBe(true);
  });

  it("keeps accents significant", () => {
    expect(matchesSearch(bm("Café notes"), "cafe")).toBe(false);
    expect(matchesSearch(bm("Cafe notes"), "café")).toBe(false);
    expect(matchesSearch(bm("Café notes"), "CAFé")).toBe(true);
  });

  it("matches a substring anywhere in the title, including inside a word", () => {
    expect(matchesSearch(bm("Pasta recipes"), "ecip")).toBe(true);
    expect(matchesSearch(bm("Pasta recipes"), "nope")).toBe(false);
  });

  it("matches a substring of the full url, including the scheme and www.", () => {
    expect(matchesSearch(bm("Pasta", "https://cooking.example.com/pasta"), "cooking")).toBe(true);
    expect(matchesSearch(bm("Pasta", "https://www.example.com/pasta"), "https://www")).toBe(true);
    expect(matchesSearch(bm("Pasta", "https://Example.com/Pasta"), "example.com/pasta")).toBe(true);
  });

  it("matches a substring of a single tag", () => {
    expect(matchesSearch(bm("100% Rust", "https://example.org/x", ["work", "reading"]), "read")).toBe(true);
    expect(matchesSearch(bm("Guide", "https://example.org/x", ["Frontend"]), "FRONT")).toBe(true);
    expect(matchesSearch(bm("Guide", "https://example.org/x", []), "front")).toBe(false);
  });

  it("requires every term, each of which may match a different field", () => {
    const pasta = bm("Pasta recipes", "https://cooking.example.com/pasta", ["Recipes", "home"]);
    expect(matchesSearch(pasta, "pasta home")).toBe(true);
    expect(matchesSearch(pasta, "home cooking")).toBe(true);
    expect(matchesSearch(pasta, "pasta work")).toBe(false);
    const c = bm("100% Rust", "https://example.org/rust_book", ["work", "reading"]);
    expect(matchesSearch(c, "work read")).toBe(true);
  });

  it("never matches a term across two tags or across the title and url", () => {
    expect(matchesSearch(bm("100% Rust", "https://example.org/x", ["work", "reading"]), "workread")).toBe(false);
    expect(matchesSearch(bm("x", "https://example.org/x", ["work", "reading"]), "k,r")).toBe(false);
    expect(matchesSearch(bm("Tax", "https://example.com/forms"), "taxhttps")).toBe(false);
    expect(matchesSearch(bm("Tax", "https://example.com/forms"), "Tax https")).toBe(true);
  });

  it("treats runs of whitespace between terms, and around the query, as one separator", () => {
    const pasta = bm("Pasta recipes", "https://cooking.example.com/pasta", ["home"]);
    expect(matchesSearch(pasta, "pasta   home")).toBe(true);
    expect(matchesSearch(pasta, "  pasta \t\n home  ")).toBe(true);
    expect(matchesSearch(pasta, "  pasta   work ")).toBe(false);
  });

  it("is true for an empty or whitespace-only query", () => {
    expect(matchesSearch(bm("Anything"), "")).toBe(true);
    expect(matchesSearch(bm("Anything"), "   ")).toBe(true);
    expect(matchesSearch(bm("Anything"), " \t\n ")).toBe(true);
  });

  it("matches special characters literally", () => {
    expect(matchesSearch(bm("C++ tips"), "c++")).toBe(true);
    expect(matchesSearch(bm("C tips"), "c++")).toBe(false);
    expect(matchesSearch(bm("Anything at all"), ".*")).toBe(false);
    expect(matchesSearch(bm("regex .* cheat sheet"), ".*")).toBe(true);
    expect(matchesSearch(bm("a b c"), "[a]")).toBe(false);
    expect(matchesSearch(bm("array [a] index"), "[a]")).toBe(true);
    expect(matchesSearch(bm("No percent here"), "%")).toBe(false);
    expect(matchesSearch(bm("100% Rust"), "%")).toBe(true);
    expect(matchesSearch(bm("Rust", "https://example.org/rust_book"), "_")).toBe(true);
    expect(matchesSearch(bm("Rust", "https://example.org/rust_book"), "r_st")).toBe(false);
    expect(matchesSearch(bm("No underscore"), "_")).toBe(false);
  });

  it("does not match `é` against `e`, in either direction", () => {
    // The url has no `e` or `é`, so only the title is compared.
    const url = "https://cv.org/1";
    expect(matchesSearch(bm("Resume", url), "é")).toBe(false);
    expect(matchesSearch(bm("Résumé", url), "e")).toBe(false);
    expect(matchesSearch(bm("Résumé", url, ["Résumé"]), "e")).toBe(false);
    expect(matchesSearch(bm("Résumé", url), "é")).toBe(true);
  });
});

describe("matchesSearch regressions", () => {
  it("CR-1: matches the url fragment, since the full url is searched exactly as stored (search D21)", () => {
    const withFragment = { title: "x", url: "https://a.com/p#intro", tags: [] };
    expect(matchesSearch(withFragment, "intro")).toBe(true);
    expect(matchesSearch(withFragment, "#intro")).toBe(true);
    expect(matchesSearch(withFragment, "p#in")).toBe(true);
  });
});
