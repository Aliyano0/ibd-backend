# 001 - Project Configuration Setup

**Feature:** Initial Project Configuration
**Status:** ✅ Completed
**Date:** June 8, 2026
**Author:** Development Team

---

## Overview

This document describes the initial configuration setup for the Iqbal Book Depot backend project, including all essential configuration files for development, testing, code quality, and deployment.

---

## Configuration Files Created

### 1. Environment Variables

**File:** `.env.example`
**Purpose:** Template for environment configuration

**Key Sections:**
- Application settings (PORT, NODE_ENV, API_VERSION)
- Database configuration (Neon PostgreSQL URLs)
- Authentication (Better-auth, JWT secrets)
- Email service (SendGrid/AWS SES)
- File storage (Cloudinary/AWS S3)
- Redis (caching and job queues)
- Rate limiting settings
- Business information for invoices
- Logging configuration

**Action Required:**
- Copy `.env.example` to `.env`
- Fill in actual credentials and secrets
- Never commit `.env` to version control

---

### 2. TypeScript Configuration

**File:** `tsconfig.json`
**Purpose:** TypeScript compiler configuration

**Key Features:**
- Strict type checking enabled
- Path aliases configured for clean imports:
  - `@/` → `./src/`
  - `@config/` → `./src/config/`
  - `@controllers/` → `./src/controllers/`
  - `@services/` → `./src/services/`
  - `@middleware/` → `./src/middleware/`
  - `@routes/` → `./src/routes/`
  - `@utils/` → `./src/utils/`
  - `@types/` → `./src/types/`
  - `@validators/` → `./src/validators/`
  - `@jobs/` → `./src/jobs/`
- Output directory: `./dist`
- Source maps enabled for debugging
- Module system: NodeNext (ES modules)
- Target: ES2022

---

### 3. ESLint Configuration

**File:** `.eslintrc.json`
**Purpose:** Code linting and style enforcement

**Rules Configured:**
- TypeScript-ESLint recommended rules
- No unused variables (except those prefixed with `_`)
- Explicit any types warned
- Floating promises must be caught
- Console statements warned (except error/warn)
- Prefer const over let
- No var allowed

**Usage:**
```bash
npm run lint        # Check for linting errors
npm run lint:fix    # Auto-fix linting errors
```

---

### 4. Prettier Configuration

**File:** `.prettierrc`
**Purpose:** Code formatting

**Settings:**
- Tab width: 2 spaces
- Single quotes: false (use double quotes)
- Semicolons: required
- Trailing commas: all
- Bracket spacing: enabled
- Arrow parens: always

**Usage:**
```bash
npm run format       # Format all files
npm run format:check # Check formatting
```

---

### 5. Jest Configuration

**File:** `jest.config.js`
**Purpose:** Testing framework configuration

**Features:**
- TypeScript support via ts-jest
- Test environment: Node.js
- Coverage collection from src/**/*.ts
- Path aliases mapped (same as tsconfig)
- Setup file: tests/setup.ts
- Test patterns: *.test.ts, *.spec.ts

**Usage:**
```bash
npm run test              # Run all tests
npm run test:watch        # Run tests in watch mode
npm run test:coverage     # Run tests with coverage
npm run test:integration  # Run integration tests only
```

---

### 6. Git Ignore

**File:** `.gitignore`
**Purpose:** Specify files to exclude from version control

**Ignored Items:**
- node_modules/
- .env and all environment variants
- dist/ and build/ directories
- logs/ and *.log files
- Coverage reports
- IDE-specific files
- OS-specific files
- Prisma generated files
- Temporary files
- PM2 logs

---

### 7. Editor Config

**File:** `.editorconfig`
**Purpose:** Maintain consistent coding styles across editors

**Settings:**
- UTF-8 encoding
- LF line endings
- 2-space indentation for TS/JS/JSON
- Insert final newline
- Trim trailing whitespace

---

### 8. Package.json Scripts

**Updated:** `package.json`
**Purpose:** NPM scripts for common tasks

**Available Scripts:**

**Development:**
- `npm run dev` - Start development server with hot reload
- `npm run build` - Compile TypeScript to JavaScript
- `npm run start` - Run production build
- `npm run start:prod` - Start with PM2 process manager

**Database (Prisma):**
- `npm run prisma:generate` - Generate Prisma Client
- `npm run prisma:migrate` - Create and apply migrations
- `npm run prisma:migrate:prod` - Deploy migrations to production
- `npm run prisma:studio` - Open Prisma Studio GUI
- `npm run prisma:seed` - Seed database with initial data
- `npm run db:push` - Push schema changes to database
- `npm run db:reset` - Reset database and re-run migrations

**Testing:**
- `npm run test` - Run all tests
- `npm run test:watch` - Run tests in watch mode
- `npm run test:coverage` - Run tests with coverage report
- `npm run test:integration` - Run integration tests only

**Code Quality:**
- `npm run lint` - Check for linting errors
- `npm run lint:fix` - Fix linting errors automatically
- `npm run format` - Format code with Prettier
- `npm run format:check` - Check if code is formatted
- `npm run type-check` - Check TypeScript types without emitting

**Utilities:**
- `npm run create-admin` - Create first admin user
- `npm run seed-categories` - Seed product categories

---

## Project Structure

Current folder structure:
```
ibd-backend/
├── src/
│   ├── controllers/      # Request handlers
│   ├── services/         # Business logic
│   ├── middleware/       # Express middleware
│   ├── routes/           # Route definitions
│   ├── utils/            # Utility functions
│   ├── validators/       # Zod validation schemas
│   ├── types/            # TypeScript type definitions
│   ├── config/           # Configuration files
│   ├── jobs/             # Background jobs
│   ├── models/           # (if needed)
│   ├── db/               # (if needed)
│   ├── app.ts            # Express app setup
│   ├── server.ts         # Server entry point
│   └── index.ts          # (legacy, can be removed)
├── prisma/               # Prisma schema and migrations
├── tests/                # Test files
│   ├── unit/             # Unit tests
│   ├── integration/      # Integration tests
│   └── setup.ts          # Test setup
├── scripts/              # Utility scripts
├── spec/                 # Feature documentation
├── docs/                 # API documentation
├── public/               # Static files
├── logs/                 # Log files (gitignored)
└── dist/                 # Compiled output (gitignored)
```

---

## Technology Stack

**Core:**
- Node.js 22.x LTS
- TypeScript 6.0.3
- Express.js 5.2.1

**Database:**
- Neon PostgreSQL (Serverless)
- Prisma ORM 7.8.0

**Authentication:**
- Better-auth 1.6.11
- JWT tokens

**Validation:**
- Zod 4.4.3

**Testing:**
- Jest 30.4.2
- Supertest 7.2.2
- ts-jest 29.4.11

**Code Quality:**
- ESLint 10.4.0
- Prettier 3.8.3
- TypeScript ESLint

---

## Next Steps

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Set Up Environment Variables**
   - Copy `.env.example` to `.env`
   - Configure database URL (Neon PostgreSQL)
   - Set JWT secrets
   - Configure email service
   - Set up file storage credentials

3. **Initialize Prisma**
   - Create Prisma schema
   - Run initial migration
   - Generate Prisma Client

4. **Create Folder Structure**
   - Implement all folders in src/
   - Create boilerplate files

5. **Implement Core Features**
   - Database connection
   - Express app setup
   - Basic middleware
   - Health check endpoint

---

## Security Considerations

✅ **Implemented:**
- Strict TypeScript configuration
- Environment variables for secrets
- .gitignore prevents credential commits
- ESLint rules for code quality

⚠️ **To Be Implemented:**
- Helmet.js for security headers
- Rate limiting middleware
- CORS configuration
- Input validation with Zod
- Password hashing with bcrypt
- JWT token management

---

## Maintenance

**File Update Frequency:**
- `.env.example` - Update when adding new environment variables
- `tsconfig.json` - Rarely, only for major changes
- `package.json` - Update when adding dependencies or scripts
- `.eslintrc.json` - Update when changing linting rules
- `.gitignore` - Update when new ignore patterns needed

**Version Control:**
- ✅ Commit: All configuration files
- ❌ Never commit: .env file with actual secrets

---

## Troubleshooting

### TypeScript Path Aliases Not Working
**Solution:**
- Ensure `baseUrl` and `paths` are set in `tsconfig.json`
- Rebuild the project: `npm run build`
- Restart your IDE/editor

### ESLint Errors After Changes
**Solution:**
- Run `npm run lint:fix` to auto-fix
- Check `.eslintrc.json` for conflicting rules
- Restart ESLint server in your editor

### Jest Cannot Find Modules
**Solution:**
- Ensure path aliases are configured in `jest.config.js`
- Check `moduleNameMapper` matches `tsconfig.json` paths
- Run `npm install` to ensure dependencies are installed

---

## References

- [TypeScript Documentation](https://www.typescriptlang.org/docs/)
- [ESLint Rules](https://eslint.org/docs/rules/)
- [Prettier Options](https://prettier.io/docs/en/options.html)
- [Jest Configuration](https://jestjs.io/docs/configuration)
- [Express.js Guide](https://expressjs.com/en/guide/routing.html)

---

**Last Updated:** June 8, 2026
**Status:** ✅ Configuration Complete - Ready for Development
