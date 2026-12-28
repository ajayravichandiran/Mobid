import assert from "node:assert/strict";
import test from "node:test";
import { validateProductionConfig } from "../src/config/production-config.js";

const validJwtSecret = "production-signing-secret-".padEnd(40, "x");

test("requires a sufficiently long non-placeholder production JWT secret", () => {
  for (const JWT_SECRET of [
    undefined,
    "short-secret",
    "replace_with_a_long_random_secret",
    "ci-only-dummy-jwt-secret-for-automated-tests-not-production",
  ]) {
    assert.throws(
      () =>
        validateProductionConfig({
          NODE_ENV: "production",
          JWT_SECRET,
        }),
      /JWT_SECRET/,
    );
  }
});

test("requires complete non-placeholder Razorpay credentials when test payments are active", () => {
  const validPaymentConfig = {
    NODE_ENV: "production",
    JWT_SECRET: validJwtSecret,
    RAZORPAY_MODE: "test",
    RAZORPAY_KEY_ID: "rzp_test_configured",
    RAZORPAY_KEY_SECRET: "razorpay-test-secret-value",
    RAZORPAY_WEBHOOK_SECRET: "razorpay-webhook-secret-value",
  };

  for (const override of [
    { RAZORPAY_KEY_ID: undefined },
    { RAZORPAY_KEY_ID: "rzp_test_replace_me" },
    { RAZORPAY_KEY_SECRET: "replace_with_razorpay_test_secret" },
    { RAZORPAY_WEBHOOK_SECRET: undefined },
  ]) {
    assert.throws(
      () => validateProductionConfig({ ...validPaymentConfig, ...override }),
      /Razorpay/,
    );
  }

  assert.doesNotThrow(() => validateProductionConfig(validPaymentConfig));
});

test("does not apply production secret checks to development or CI", () => {
  assert.doesNotThrow(() =>
    validateProductionConfig({
      NODE_ENV: "test",
      JWT_SECRET: "ci-only-dummy-jwt-secret-for-automated-tests-not-production",
    }),
  );
});
