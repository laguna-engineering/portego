import { describe, expect, test } from "bun:test";
import { buildGithubOptions, readGithubSettings } from "./github.ts";

describe("readGithubSettings", () => {
  test("names every missing credential at once", () => {
    expect(readGithubSettings({})).toEqual({
      ok: false,
      missing: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
    });
  });
});

describe("buildGithubOptions", () => {
  test("keeps Better Auth's verified-email rule, which reads GitHub's email list", () => {
    const options = buildGithubOptions({ clientId: "id", clientSecret: "secret" });
    expect(options.mapProfileToUser).toBeUndefined();
  });
});
