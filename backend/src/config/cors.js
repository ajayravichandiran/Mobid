const LOCAL_ORIGINS = [
  "http://localhost:8100",
  "http://localhost",
  "https://localhost",
];

export function resolveAllowedOrigins(env = process.env) {
  const isProduction = env.NODE_ENV === "production";
  const configured = env.CORS_ORIGINS;

  if (configured === undefined || configured.trim() === "") {
    if (isProduction) {
      throw new Error(
        "CORS_ORIGINS must contain explicit origins in production.",
      );
    }
    return [...LOCAL_ORIGINS];
  }

  const origins = configured
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (isProduction && (!origins.length || origins.includes("*"))) {
    throw new Error(
      "CORS_ORIGINS must contain explicit origins and cannot include '*' in production.",
    );
  }

  return origins;
}
