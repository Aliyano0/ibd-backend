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

/**
 * Custom timestamp formatter for Pakistan Standard Time (PKT = UTC+5)
 */
const pktTimestamp = winston.format((info) => {
  const date = new Date();
  // Convert to PKT (UTC+5)
  const pktDate = new Date(date.getTime() + (5 * 60 * 60 * 1000));

  const year = pktDate.getUTCFullYear();
  const month = String(pktDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(pktDate.getUTCDate()).padStart(2, '0');
  const hours = String(pktDate.getUTCHours()).padStart(2, '0');
  const minutes = String(pktDate.getUTCMinutes()).padStart(2, '0');
  const seconds = String(pktDate.getUTCSeconds()).padStart(2, '0');
  const milliseconds = String(pktDate.getUTCMilliseconds()).padStart(3, '0');

  info.timestamp = `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${milliseconds} PKT`;
  return info;
});

// Define log format for files (JSON)
const fileFormat = winston.format.combine(
  pktTimestamp(),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json(),
);

// Console format for development (pretty-printed)
const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: true }),
  pktTimestamp(),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const metaString = Object.keys(meta).length ? JSON.stringify(meta, null, 2) : '';
    return `${timestamp} [${level}]: ${message} ${metaString}`;
  }),
);

// Production console format (optimized for Hugging Face Space logs readability)
const productionConsoleFormat = winston.format.combine(
  pktTimestamp(),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const levelLabel = `[${level.toUpperCase()}]`.padEnd(7);

    // Format metadata for better readability
    let metaString = '';
    if (Object.keys(meta).length > 0) {
      // Special handling for common metadata structures
      const { service, environment, version, error, ...otherMeta } = meta;

      if (error && typeof error === 'object') {
        const err = error as { name?: string; message?: string; stack?: string };
        // Format error details on separate lines
        metaString += `\n  ❌ Error: ${err.name || 'Error'}: ${err.message || 'Unknown error'}`;
        if (err.stack) {
          // Indent stack trace for readability
          const stackLines = err.stack.split('\n');
          const indentedStack = stackLines.map(line => `    ${line}`).join('\n');
          metaString += `\n  Stack:\n${indentedStack}`;
        }
      }

      if (Object.keys(otherMeta).length > 0) {
        // Format other metadata as key-value pairs
        metaString += '\n  📋 Details:';
        Object.entries(otherMeta).forEach(([key, value]) => {
          const formattedValue = typeof value === 'object'
            ? JSON.stringify(value, null, 2).split('\n').map((line, i) => i === 0 ? line : `      ${line}`).join('\n')
            : value;
          metaString += `\n    • ${key}: ${formattedValue}`;
        });
      }
    }

    // Add visual separator for errors and warnings
    const separator = (level === 'error' || level === 'warn') ? '\n' + '─'.repeat(80) : '';

    return `${separator}\n⏰ ${timestamp} ${levelLabel} ${message}${metaString}\n`;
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
