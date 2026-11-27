import { describe, expect, it } from "vitest";

import { compareText, directoryOf, manifestPathIn, normalizeFileKey, resolveRef } from "./paths.js";

describe("browser paths", () => {
  it("normalizes exported file keys", () => {
    expect(normalizeFileKey("./teams//desk/./Spawnfile")).toBe("teams/desk/Spawnfile");
    expect(normalizeFileKey("Spawnfile")).toBe("Spawnfile");
  });

  it.each(["/etc/passwd", "C:/x", "a\\b", "../x", "a/../../b", "./", "a\u0000b"])(
    "refuses unsafe file key %j",
    (key) => {
      expect(() => normalizeFileKey(key)).toThrow();
    }
  );

  it("resolves nested relative refs inside the tree", () => {
    expect(resolveRef("teams/a/teams/b", "../../../../agents/mara", "team b")).toBe("agents/mara");
    expect(resolveRef("", "./teams/a/", "root")).toBe("teams/a");
    expect(resolveRef("teams/a", "../..", "team a")).toBe("");
  });

  it("refuses refs that leave the tree or are not portable", () => {
    expect(() => resolveRef("teams/a", "../../../agents/mara", "team a")).toThrow(/outside the exported tree/);
    expect(() => resolveRef("", "/abs", "root")).toThrow(/Absolute/);
    expect(() => resolveRef("", "a\\b", "root")).toThrow(/forward slashes/);
    expect(() => resolveRef("", "", "root")).toThrow(/empty ref/);
  });

  it("derives directories and manifest paths", () => {
    expect(directoryOf("Spawnfile")).toBe("");
    expect(directoryOf("agents/mara/Spawnfile")).toBe("agents/mara");
    expect(manifestPathIn("")).toBe("Spawnfile");
    expect(manifestPathIn("agents/mara")).toBe("agents/mara/Spawnfile");
    expect(["b", "a", "B"].sort(compareText)).toEqual(["B", "a", "b"]);
    expect(compareText("a", "a")).toBe(0);
  });
});
