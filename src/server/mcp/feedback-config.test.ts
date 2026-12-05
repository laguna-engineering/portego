import { describe, expect, test } from "bun:test";
import { parseAuthConfig } from "../auth/config.ts";
import { parseEnv } from "../env.ts";

const allowed = { AUTH_ALLOWED_EMAIL_DOMAINS: "acme.example" };

describe("the AGENT_FEEDBACK setting", () => {
  test("is off unless set to true", () => {
    expect(parseAuthConfig(parseEnv({}), allowed).agentFeedback).toBe(false);
  });

  test("turns agent feedback on with an admin", () => {
    const source = { ...allowed, AGENT_FEEDBACK: "true", PORTEGO_ADMINS: "admin@acme.example" };
    expect(parseAuthConfig(parseEnv(source), source).agentFeedback).toBe(true);
  });

  // Agents could submit feedback that nobody could read.
  test("refuses to start without an admin", () => {
    const source = { ...allowed, AGENT_FEEDBACK: "true" };
    expect(() => parseAuthConfig(parseEnv(source), source)).toThrow(
      /AGENT_FEEDBACK=true needs PORTEGO_ADMINS/,
    );
  });
});
