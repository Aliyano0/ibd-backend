import winston from 'winston';
import path from 'path';
import fs from 'fs';

const logLevel = process.env.LOG_LEVEL || 'info';
const logFilePath = process.env.LOG_FILE_PATH || './logs';

// Ensure logs directory exists
if (!fs.existsSync(logFilePath)) {
  fs.mkdirSync(logFilePath, { recursive: true });
}

// Custom log levels including HTTP
const customLevels = {
  levels: {
    error: 0,
    warn: 1,
    info: 2,
    http: 3,
    debug: 4,
  },
  colors: {
    error: 'red',
    warn: 'yellow',
    info: 'green',
    http: 'magenta',
    debug: 'blue',
  },
};

// Add custom colors to winston
winston.addColors(customLevels.colors);

// Define log format for files (JSON)
const fileFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json(),
);

// Console format for development (pretty-printed)
const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: true }),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const metaString = Object.keys(meta).length ? JSON.stringify(meta, null, 2) : '';
    return `${timestamp} [${level}]: ${message} ${metaString}`;
  }),
);

// Production console format (structured but readable)
const productionConsoleFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const metaString = Object.keys(meta).length ? JSON.stringify(meta) : '';
    return `${timestamp} [${level.toUpperCase()}]: ${message} ${metaString}`;
  }),
);

// Create logger instance
const logger = winston.createLogger({
  levels: customLevels.levels,
  level: logLevel,
  format: fileFormat,
  defaultMeta: {
    service: 'ibd-backend',
    environment: process.env.NODE_ENV || 'development',
    version: process.env.npm_package_version || '1.0.0',
  },
  transports: [
    // Error logs
    new winston.transports.File({
      filename: path.join(logFilePath, 'error.log'),
      level: 'error',
      maxsize: 5242880, // 5MB
      maxFiles: 5,
      tailable: true,
    }),
    // Warning logs
    new winston.transports.File({
      filename: path.join(logFilePath, 'warn.log'),
      level: 'warn',
      maxsize: 5242880, // 5MB
      maxFiles: 3,
      tailable: true,
    }),
    // HTTP access logs
    new winston.transports.File({
      filename: path.join(logFilePath, 'http.log'),
      level: 'http',
      maxsize: 10485760, // 10MB
      maxFiles: 7,
      tailable: true,
    }),
    // Combined logs (all levels)
    new winston.transports.File({
      filename: path.join(logFilePath, 'combined.log'),
      maxsize: 10485760, // 10MB
      maxFiles: 5,
      tailable: true,
    }),
  ],
  // Handle exceptions and rejections
  exceptionHandlers: [
    new winston.transports.File({
      filename: path.join(logFilePath, 'exceptions.log'),
      maxsize: 5242880, // 5MB
      maxFiles: 3,
    }),
  ],
  rejectionHandlers: [
    new winston.transports.File({
      filename: path.join(logFilePath, 'rejections.log'),
      maxsize: 5242880, // 5MB
      maxFiles: 3,
    }),
  ],
});

// Console logging based on environment
if (process.env.NODE_ENV === 'production') {
  // Production: structured console logs
  logger.add(
    new winston.transports.Console({
      format: productionConsoleFormat,
      level: 'info', // Only info and above in production console
    }),
  );
} else {
  // Development: pretty console logs with colors
  logger.add(
    new winston.transports.Console({
      format: consoleFormat,
      level: 'debug', // Show all logs in development
    }),
  );
}

// Create convenience methods for common patterns
logger.logRequest = (method: string, path: string, meta?: Record<string, unknown>) => {
  logger.http(`${method} ${path}`, meta);
};

logger.logPerformance = (operation: string, duration: number, meta?: Record<string, unknown>) => {
  logger.info(`Performance: ${operation}`, { duration: `${duration}ms`, ...meta });
};

logger.logError = (error: Error, meta?: Record<string, unknown>) => {
  logger.error(error.message, {
    error: {
      name: error.name,
      message: error.message,
      stack: error.stack,
    },
    ...meta,
  });
};

// Extend logger type
declare module 'winston' {
  interface Logger {
    logRequest: (method: string, path: string, meta?: Record<string, unknown>) => void;
    logPerformance: (operation: string, duration: number, meta?: Record<string, unknown>) => void;
    logError: (error: Error, meta?: Record<string, unknown>) => void;
  }
}

export default logger;
