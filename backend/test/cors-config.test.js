import assert from "node:assert/strict";
import test from "node:test";
import { resolveAllowedOrigins } from "../src/config/cors.js";

const localOrigins = [
  "http://localhost:8100",
  "http://localhost",
  "https://localhost",
];

test("uses localhost origins when development CORS config is unset", () => {
  assert.deepEqual(
    resolveAllowedOrigins({ NODE_ENV: "development" }),
    localOrigins,
  );
});

test("trims configured origins and ignores empty entries", () => {
  assert.deepEqual(
    resolveAllowedOrigins({
      NODE_ENV: "development",
      CORS_ORIGINS: " https://mobid.example, ,https://admin.mobid.example ",
    }),
    ["https://mobid.example", "https://admin.mobid.example"],
  );
});

test("uses localhost fallback for an empty development setting", () => {
  assert.deepEqual(
    resolveAllowedOrigins({
      NODE_ENV: "development",
      CORS_ORIGINS: "  ",
    }),
    localOrigins,
  );
});

test("rejects missing, empty, and wildcard production CORS config", () => {
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", CORS_ORIGINS: " , " },
    { NODE_ENV: "production", CORS_ORIGINS: "*" },
    { NODE_ENV: "production", CORS_ORIGINS: "https://mobid.example, *" },
  ]) {
    assert.throws(() => resolveAllowedOrigins(env), /CORS_ORIGINS/);
  }
});

test("accepts explicit production origins", () => {
  assert.deepEqual(
    resolveAllowedOrigins({
      NODE_ENV: "production",
      CORS_ORIGINS: "https://mobid.example,https://admin.mobid.example",
    }),
    ["https://mobid.example", "https://admin.mobid.example"],
  );
});
