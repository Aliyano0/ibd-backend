import "dotenv/config";
import { createApp } from "./app.js";
import logger from "@utils/logger.js";
import { APP_CONFIG } from "@utils/constants.js";
import DatabaseClient from "@config/database.js";

const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || "development";

/**
 * Start the server
 */
const startServer = async (): Promise<void> => {
  try {
    // Connect to database first
    logger.info("Starting application...");
    await DatabaseClient.connect();

    // Create Express app after database is connected
    const app = createApp();

    const server = app.listen(PORT, () => {
      logger.info(`🚀 ${APP_CONFIG.NAME} API Server Started`, {
        environment: NODE_ENV,
        port: PORT,
        version: APP_CONFIG.VERSION,
        apiVersion: APP_CONFIG.API_VERSION,
      });
      logger.info(`📝 API available at: http://localhost:${PORT}/api/${APP_CONFIG.API_VERSION}`);
      logger.info(`🏥 Health check: http://localhost:${PORT}/api/${APP_CONFIG.API_VERSION}/health`);
    });

    // Graceful shutdown
    const gracefulShutdown = (signal: string): void => {
      logger.info(`${signal} received. Starting graceful shutdown...`);

      server.close(() => {
        logger.info("HTTP server closed");

        // Close database connections, Redis, etc.
        // TODO: Add cleanup logic here

        logger.info("Graceful shutdown completed");
        process.exit(0);
      });

      // Force shutdown after 10 seconds
      setTimeout(() => {
        logger.error("Forcing shutdown after timeout");
        process.exit(1);
      }, 10000);
    };

    // Listen for termination signals
    process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
    process.on("SIGINT", () => gracefulShutdown("SIGINT"));

    // Handle uncaught exceptions
    process.on("uncaughtException", (error: Error) => {
      logger.error("Uncaught Exception:", error);
      gracefulShutdown("uncaughtException");
    });

    // Handle unhandled promise rejections
    process.on("unhandledRejection", (reason: unknown) => {
      logger.error("Unhandled Rejection:", reason);
      gracefulShutdown("unhandledRejection");
    });
  } catch (error) {
    logger.error("Failed to start server:", error);
    process.exit(1);
  }
};

// Start the server (startServer reports its own failures and exits)
void startServer();
