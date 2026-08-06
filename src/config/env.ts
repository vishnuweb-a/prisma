import dotenv from "dotenv";
dotenv.config();

const env = {
  PORT: process.env.PORT || 3000,
  DATABASE_URL: process.env.DATABASE_URL || "",
  JWT_SECRET: process.env.JWT_SECRET || "your_jwt_secret",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "1h",
  REFRESH_SECRET: process.env.REFRESH_SECRET || "your_refresh_secret",
  REFRESH_EXPIRES_IN: process.env.REFRESH_EXPIRES_IN || "7d",
};  


export { env };