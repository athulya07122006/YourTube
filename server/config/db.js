import mongoose from "mongoose";

let isConnected = false;
let dbInitialized = false;

export const isDatabaseInitialized = () =>
  dbInitialized || mongoose.connection.readyState !== 0;

export const connectDB = async (url) => {
  const dbUrl = url || process.env.DB_URL;

  if (!dbUrl) {
    const errorMsg = "MongoDB connection error: DB_URL is not defined in environment variables.";
    console.error(errorMsg);
    throw new Error(errorMsg);
  }

  if (dbUrl.includes("<db_password>")) {
    const errorMsg = "MongoDB connection error: DB_URL contains placeholder '<db_password>'. Please replace with actual Atlas credentials in server/.env.";
    console.error(errorMsg);
    throw new Error(errorMsg);
  }

  if (isConnected && mongoose.connection.readyState === 1) {
    console.log("Using existing MongoDB connection.");
    return mongoose.connection;
  }

  // Setup connection event listeners
  if (mongoose.connection.listenerCount("connected") === 0) {
    mongoose.connection.on("connected", () => {
      isConnected = true;
      dbInitialized = true;
      console.log("MongoDB connection successfully established.");
    });

    mongoose.connection.on("error", (err) => {
      console.error("MongoDB connection runtime error:", err.message);
    });

    mongoose.connection.on("disconnected", () => {
      isConnected = false;
      console.warn("MongoDB disconnected.");
    });
  }

  try {
    dbInitialized = true;
    const conn = await mongoose.connect(dbUrl, {
      autoIndex: true,
      serverSelectionTimeoutMS: 5000,
    });
    isConnected = true;
    console.log(`MongoDB connected: ${conn.connection.host || "Atlas/Local"}`);
    return conn.connection;
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error.message);
    throw error;
  }
};

export const closeDB = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
    isConnected = false;
    console.log("MongoDB connection closed.");
  }
};

// Graceful process shutdown handlers
process.on("SIGINT", async () => {
  await closeDB();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await closeDB();
  process.exit(0);
});

export default connectDB;
