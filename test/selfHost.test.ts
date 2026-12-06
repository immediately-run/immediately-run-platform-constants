import { SELF_HOST_BASES, SELFHOST_DIR, SELFHOST_INDEX_PATH, selfHostVersionUrl } from "../src/index";

describe("self-hosted module origins (R3-1439)", () => {
  it("names the SDK's published origin", () => {
    expect(SELF_HOST_BASES["@immediately-run/sdk"]).toBe("https://immediately-run.github.io/immediately-run-sdk");
  });

  it("builds the versioned directory URL", () => {
    expect(selfHostVersionUrl("@immediately-run/sdk", "0.93.0")).toBe(
      "https://immediately-run.github.io/immediately-run-sdk/v/0.93.0",
    );
  });

  it("refuses a module that is not self-hosted", () => {
    expect(() => selfHostVersionUrl("react", "19.0.0")).toThrow("react is not a self-hosted module");
  });

  it("refuses names inherited from Object.prototype with the same error", () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(() => selfHostVersionUrl(name, "1.0.0")).toThrow(`${name} is not a self-hosted module`);
    }
  });

  it("is frozen, so no consumer can repoint it at runtime", () => {
    expect(Object.isFrozen(SELF_HOST_BASES)).toBe(true);
  });

  it("places the self-host index under the sidecar", () => {
    expect(SELFHOST_DIR).toBe(".immediately.run/selfhost");
    expect(SELFHOST_INDEX_PATH).toBe(".immediately.run/selfhost/index.json");
  });
});
