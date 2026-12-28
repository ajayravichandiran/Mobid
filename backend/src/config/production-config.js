const PLACEHOLDER_PATTERN =
  /(?:placeholder|replace[_ -]?(?:with|me)|change[_ -]?me|example|dummy|ci-only|your[_ -]?(?:jwt[_ -]?)?secret)/i;

function isConfiguredSecret(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !PLACEHOLDER_PATTERN.test(value)
  );
}

export function validateProductionConfig(env = process.env) {
  if (env.NODE_ENV !== "production") return;

  const jwtSecret = env.JWT_SECRET;
  if (
    !isConfiguredSecret(jwtSecret) ||
    Buffer.byteLength(jwtSecret, "utf8") < 32
  ) {
    throw new Error(
      "Production requires a non-placeholder JWT_SECRET of at least 32 bytes.",
    );
  }

  if (env.RAZORPAY_MODE === "test") {
    if (
      !env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") ||
      !isConfiguredSecret(env.RAZORPAY_KEY_ID) ||
      !isConfiguredSecret(env.RAZORPAY_KEY_SECRET) ||
      !isConfiguredSecret(env.RAZORPAY_WEBHOOK_SECRET)
    ) {
      throw new Error(
        "Production test-mode Razorpay requires non-placeholder key ID, key secret, and webhook secret values.",
      );
    }
  }
}
