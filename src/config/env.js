import "dotenv/config";

const requiredEnvVars = [
  "FIREBASE_PROJECT_ID",
  "FIREBASE_CLIENT_EMAIL",
  "FIREBASE_PRIVATE_KEY",
];

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    throw new Error(
      `Missing required environment variable: ${envVar}`
    );
  }
}

function parseCorsOrigins(value) {
  if (!value) return [];
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV || "development";
const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN);

if (nodeEnv === "production" && corsOrigins.length === 0) {
  throw new Error(
    "CORS_ORIGIN must be configured in production. " +
      "Set it to a comma-separated list of allowed origins."
  );
}

export const env = {
  port: process.env.PORT || 5000,
  nodeEnv,

  cors: {
    origins: corsOrigins,
  },

  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(
      /\\n/g,
      "\n"
    ),
  },

  rateLimit: {
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000,
    max: Number(process.env.RATE_LIMIT_MAX) || 100,
    writeMax: Number(process.env.RATE_LIMIT_WRITE_MAX) || 30,
    messageMax: Number(process.env.RATE_LIMIT_MESSAGE_MAX) || 60,
    destructiveMax: Number(process.env.RATE_LIMIT_DESTRUCTIVE_MAX) || 10,
  },
};