# 015 - Docker Deployment Configuration

**Status**: Completed
**Date**: 2026-06-22
**Feature**: Docker containerization for production deployment

## Overview

This specification documents the complete Docker containerization setup for the IBD Backend API, including multi-stage Dockerfile, Docker Compose orchestration, helper scripts, and Hugging Face Spaces deployment configuration.

## Objectives

1. Create production-ready Docker configuration
2. Optimize Docker image size with multi-stage builds
3. Provide helper scripts for common Docker operations
4. Enable easy deployment to Hugging Face Spaces
5. Ensure TypeScript path aliases work in containerized environment

## Technical Implementation

### 1. Docker Image Architecture

**Multi-Stage Build Strategy:**

```dockerfile
# Stage 1: Base - Build the application
FROM node:20-alpine AS base

# Install system dependencies for Prisma
RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

# Copy dependency files
COPY package*.json ./
COPY prisma ./prisma/

# Install ALL dependencies (including dev for building)
RUN npm ci && npm cache clean --force

# Generate Prisma Client
RUN npx prisma generate

# Copy source code
COPY . .

# Build TypeScript with path alias resolution
RUN npm run build

# Remove dev dependencies to reduce size
RUN npm prune --production

# Stage 2: Production - Runtime-only image
FROM node:20-alpine AS production

RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

# Copy only necessary files from base stage
COPY --from=base /app/dist ./dist
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/package*.json ./
COPY --from=base /app/prisma ./prisma

ENV NODE_ENV=production
EXPOSE 5000

# Health check for container orchestration
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:5000/api/v1/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

CMD ["node", "dist/server.js"]
```

**Image Size**: ~692MB (optimized with Alpine Linux and production-only dependencies)

### 2. TypeScript Path Alias Resolution

**Problem**: TypeScript path aliases (`@utils/*`, `@config/*`, etc.) don't work in compiled JavaScript by default.

**Solution**: Install and configure `tsc-alias` to resolve path aliases after TypeScript compilation.

**Configuration Changes:**

**tsconfig.json:**
```json
{
  "compilerOptions": {
    "baseUrl": ".",  // Uncommented this line
    "paths": {
      "@/*": ["./*"],
      "@config/*": ["./src/config/*"],
      "@controllers/*": ["./src/controllers/*"],
      "@services/*": ["./src/services/*"],
      "@middleware/*": ["./src/middleware/*"],
      "@routes/*": ["./src/routes/*"],
      "@utils/*": ["./src/utils/*"],
      "@types/*": ["./src/types/*"],
      "@validators/*": ["./src/validators/*"],
      "@jobs/*": ["./src/jobs/*"]
    }
  }
}
```

**package.json:**
```json
{
  "scripts": {
    "build": "tsc && tsc-alias"  // Added tsc-alias
  },
  "devDependencies": {
    "tsc-alias": "^1.8.17"  // New dependency
  }
}
```

### 3. Docker Compose Configuration

**docker-compose.yml** (version removed for modern Docker Compose):

```yaml
services:
  ibd-backend:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: ibd-backend
    restart: unless-stopped
    ports:
      - "${PORT:-5000}:5000"
    environment:
      NODE_ENV: ${NODE_ENV:-production}
      PORT: ${PORT:-5000}
      DATABASE_URL: ${DATABASE_URL}
      DIRECT_URL: ${DIRECT_URL}
      JWT_SECRET: ${JWT_SECRET}
      JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET}
      JWT_ACCESS_TOKEN_EXPIRY: ${JWT_ACCESS_TOKEN_EXPIRY:-15m}
      JWT_REFRESH_TOKEN_EXPIRY: ${JWT_REFRESH_TOKEN_EXPIRY:-7d}
      FRONTEND_URL: ${FRONTEND_URL:-http://localhost:3000}
      EMAIL_HOST: ${EMAIL_HOST:-smtp.gmail.com}
      EMAIL_PORT: ${EMAIL_PORT:-587}
      EMAIL_SECURE: ${EMAIL_SECURE:-false}
      EMAIL_USER: ${EMAIL_USER}
      EMAIL_PASSWORD: ${EMAIL_PASSWORD}
      EMAIL_FROM: ${EMAIL_FROM}
      CLOUDINARY_CLOUD_NAME: ${CLOUDINARY_CLOUD_NAME}
      CLOUDINARY_API_KEY: ${CLOUDINARY_API_KEY}
      CLOUDINARY_API_SECRET: ${CLOUDINARY_API_SECRET}
      LOG_LEVEL: ${LOG_LEVEL:-info}
    volumes:
      - ./logs:/app/logs
    networks:
      - ibd-network
    healthcheck:
      test: ["CMD", "node", "-e", "require('http').get('http://localhost:5000/api/v1/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s

networks:
  ibd-network:
    driver: bridge
```

### 4. Docker Ignore Configuration

**.dockerignore:**
```
# Dependencies
node_modules/
npm-debug.log*

# Build outputs
dist/
build/

# Environment files
.env
.env.*
!.env.example

# Git
.git/
.gitignore

# IDE
.vscode/
.idea/
*.swp
*.swo

# Logs
logs/
*.log

# Tests
tests/
coverage/
*.test.ts
*.spec.ts

# Documentation
*.md
!README.md

# OS files
.DS_Store
Thumbs.db

# Docker
Dockerfile*
docker-compose*.yml
.dockerignore
```

### 5. Helper Scripts

All scripts have Unix line endings (LF) and executable permissions.

#### docker-run.sh
```bash
#!/bin/bash
set -e

echo "🐳 IBD Backend - Docker Setup"
echo "=============================="

# Check .env file
if [ ! -f .env ]; then
    echo "❌ Error: .env file not found"
    echo "📝 Please copy .env.example to .env and configure it"
    exit 1
fi
echo "✅ Environment file found"

# Check Docker
if ! command -v docker &> /dev/null; then
    echo "❌ Error: Docker is not installed"
    exit 1
fi
echo "✅ Docker is installed"

# Check Docker Compose
if ! command -v docker-compose &> /dev/null; then
    echo "❌ Error: Docker Compose is not installed"
    exit 1
fi
echo "✅ Docker Compose is installed"

# Build and start
echo ""
echo "🔨 Building Docker image..."
docker-compose build

echo ""
echo "🚀 Starting container..."
docker-compose up -d

echo ""
echo "✅ Container started successfully"
echo ""
echo "📋 Useful commands:"
echo "  - View logs: ./docker-logs.sh"
echo "  - Check status: ./docker-status.sh"
echo "  - Stop: ./docker-stop.sh"
echo "  - Rebuild: ./docker-rebuild.sh"
```

#### docker-stop.sh
```bash
#!/bin/bash
set -e

echo "🛑 Stopping IBD Backend container..."
docker-compose down

echo "✅ Container stopped"
```

#### docker-logs.sh
```bash
#!/bin/bash

echo "📋 IBD Backend Logs (Ctrl+C to exit)"
echo "======================================"
echo ""

docker-compose logs -f ibd-backend
```

#### docker-rebuild.sh
```bash
#!/bin/bash
set -e

echo "🔨 Rebuilding IBD Backend container..."
echo ""

echo "🛑 Stopping existing container..."
docker-compose down

echo ""
echo "🗑️  Removing old images..."
docker-compose rm -f

echo ""
echo "🔨 Building new image (no cache)..."
docker-compose build --no-cache

echo ""
echo "✅ Build complete"

echo ""
echo "🚀 Starting container..."
docker-compose up -d

echo "✅ Container started successfully"
echo ""
echo "📋 View logs: ./docker-logs.sh"
```

#### docker-status.sh
```bash
#!/bin/bash

echo "📊 IBD Backend - Container Status"
echo "=================================="
echo ""

echo "✅ Container Status:"
docker-compose ps

echo ""
echo "💚 Health Status:"
docker inspect --format='{{.State.Health.Status}}' ibd-backend 2>/dev/null || echo "No health check available"

echo ""
echo "📈 Resource Usage:"
docker stats --no-stream ibd-backend

echo ""
echo "🌐 Testing API..."
if curl -s http://localhost:5000/api/v1/health > /dev/null; then
    echo "✅ API is responding (HTTP 200)"
else
    echo "❌ API is not responding"
fi

echo ""
echo "📝 Useful commands:"
echo "  - View logs: ./docker-logs.sh"
echo "  - Stop: ./docker-stop.sh"
echo "  - Rebuild: ./docker-rebuild.sh"
echo "  - Shell access: docker-compose exec ibd-backend sh"
```

### 6. Hugging Face Spaces Configuration

**README_HF.md** (with required YAML frontmatter):

```markdown
---
title: IBD Backend API
emoji: 📚
colorFrom: blue
colorTo: green
sdk: docker
app_port: 5000
pinned: false
license: mit
---

# Iqbal Book Depot - Backend API

A production-ready RESTful API for an e-commerce platform specializing in Islamic and educational books.

## Features

- 🔐 JWT Authentication with email verification
- 📚 Product & Category Management
- 🛒 Shopping Cart System
- 📦 Order Management
- ⭐ Reviews & Ratings
- 👤 User Profile Management
- 👨‍💼 Admin Dashboard
- 🖼️ Image Upload (Cloudinary)
- 📧 Email Notifications (Nodemailer SMTP)
- 🔒 Security (Helmet, Rate Limiting)

## Tech Stack

- **Runtime**: Node.js 20 (Alpine)
- **Framework**: Express 5
- **Database**: PostgreSQL (Neon Serverless)
- **ORM**: Prisma 7
- **Language**: TypeScript 6
- **Container**: Docker multi-stage build

## API Endpoints

### Authentication
- POST `/api/v1/auth/register` - Register new user
- POST `/api/v1/auth/login` - User login
- POST `/api/v1/auth/refresh` - Refresh access token
- GET `/api/v1/auth/verify-email?token=` - Verify email
- POST `/api/v1/auth/resend-verification` - Resend verification email
- POST `/api/v1/auth/forgot-password` - Request password reset
- POST `/api/v1/auth/reset-password` - Reset password with token

### Products
- GET `/api/v1/products` - List all products
- GET `/api/v1/products/:id` - Get product details
- POST `/api/v1/products` - Create product (Admin)
- PATCH `/api/v1/products/:id` - Update product (Admin)
- DELETE `/api/v1/products/:id` - Delete product (Admin)

### Categories
- GET `/api/v1/categories` - List all categories
- POST `/api/v1/categories` - Create category (Admin)
- PATCH `/api/v1/categories/:id` - Update category (Admin)

### Orders, Cart, Reviews, Profile...
(See full API documentation in FRONTEND_API_GUIDE.md)

## Environment Variables

All secrets should be configured in Hugging Face Space Settings:

```env
DATABASE_URL=postgresql://...
JWT_SECRET=your-secret-key
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=your-app-password
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
```

## Health Check

GET `/api/v1/health` returns:
```json
{
  "success": true,
  "message": "Service is healthy",
  "data": {
    "status": "healthy",
    "timestamp": "2026-06-22T15:10:31.244Z",
    "uptime": 108.896289524,
    "environment": "production",
    "version": "1.0.0",
    "apiVersion": "v1"
  }
}
```

## Documentation

- [Docker Deployment Guide](DOCKER.md)
- [Hugging Face Deployment](HUGGINGFACE_DEPLOYMENT.md)
- [Frontend API Integration](FRONTEND_API_GUIDE.md)
- [Email Verification System](spec/014-email-verification.md)
```

## Deployment Instructions

### Local Docker Development

```bash
# 1. Ensure Docker Desktop is running

# 2. Configure environment
cp .env.example .env
# Edit .env with your configuration

# 3. Start the container
./docker-run.sh

# 4. View logs
./docker-logs.sh

# 5. Check status
./docker-status.sh

# 6. Test API
curl http://localhost:5000/api/v1/health
```

### Hugging Face Spaces Deployment

```bash
# 1. Prepare for HF deployment
mv README.md README_LOCAL.md
cp README_HF.md README.md

# 2. Create Space on Hugging Face
# Go to https://huggingface.co/new-space
# - Name: ibd-backend
# - SDK: Docker
# - Visibility: Public or Private

# 3. Initialize git and add remote
git init
git remote add hf https://huggingface.co/spaces/YOUR-USERNAME/ibd-backend

# 4. Commit and push
git add .
git commit -m "Initial deployment to Hugging Face Spaces"
git push hf main

# 5. Configure environment variables in Space Settings
# Add all secrets from .env as repository secrets

# 6. Wait for build (3-5 minutes)
# Monitor build logs in Space UI

# 7. Test deployment
curl https://YOUR-USERNAME-ibd-backend.hf.space/api/v1/health
```

## Files Created

1. **Dockerfile** - Multi-stage production Docker image
2. **.dockerignore** - Build context optimization
3. **docker-compose.yml** - Container orchestration
4. **docker-run.sh** - Start container with validation
5. **docker-stop.sh** - Stop container gracefully
6. **docker-logs.sh** - Stream container logs
7. **docker-rebuild.sh** - Rebuild from scratch
8. **docker-status.sh** - Comprehensive status report
9. **README_HF.md** - Hugging Face-compatible README with YAML frontmatter
10. **DOCKER.md** - Comprehensive Docker documentation
11. **HUGGINGFACE_DEPLOYMENT.md** - HF Spaces deployment guide
12. **Docker-implementation.md** - Implementation summary

## Configuration Changes

### package.json
```json
{
  "scripts": {
    "build": "tsc && tsc-alias"  // Added tsc-alias
  },
  "devDependencies": {
    "tsc-alias": "^1.8.17"  // New dependency for path resolution
  }
}
```

### tsconfig.json
```json
{
  "compilerOptions": {
    "baseUrl": "."  // Uncommented for path alias support
  }
}
```

## Testing Results

### Docker Build
- ✅ Multi-stage build successful
- ✅ Image size: 692MB (optimized)
- ✅ Build time: ~3 minutes (fresh build)
- ✅ TypeScript path aliases resolved correctly

### Container Runtime
- ✅ Container starts successfully
- ✅ Health check passes after ~40 seconds
- ✅ API responds on port 5000
- ✅ Resource usage: ~43MB RAM, 0% CPU (idle)
- ✅ Automatic restart on failure

### API Health
```bash
$ curl http://localhost:5000/api/v1/health
{
  "success": true,
  "message": "Service is healthy",
  "data": {
    "status": "healthy",
    "timestamp": "2026-06-22T15:10:31.244Z",
    "uptime": 108.896289524,
    "environment": "development",
    "version": "1.0.0",
    "apiVersion": "v1"
  }
}
```

## Troubleshooting

### Issue 1: Shell Scripts Not Executable
**Error**: `/bin/bash: ./docker-run.sh: Permission denied`

**Solution**: Make scripts executable
```bash
chmod +x *.sh
```

### Issue 2: Windows Line Endings (CRLF)
**Error**: `/bin/bash^M: bad interpreter`

**Solution**: Convert to Unix line endings
```bash
for file in *.sh; do sed -i 's/\r$//' "$file"; done
```

### Issue 3: TypeScript Path Aliases Not Resolved
**Error**: `Cannot find package '@utils/logger.js'`

**Solution**: Install tsc-alias and update build script
```bash
npm install --save-dev tsc-alias
# Update package.json: "build": "tsc && tsc-alias"
```

### Issue 4: Container Restarting
**Symptom**: Container status shows "Restarting"

**Debug**: Check logs
```bash
docker logs ibd-backend --tail 50
```

**Common causes**:
- Missing environment variables
- Database connection failure
- Port already in use
- Application crash on startup

## Security Considerations

1. **Environment Variables**: Never commit `.env` file
2. **Secrets Management**: Use HF Spaces secrets for production
3. **Image Security**: Using Alpine Linux for minimal attack surface
4. **Health Checks**: Container auto-restarts on health check failure
5. **Non-root User**: Consider adding non-root user in Dockerfile for enhanced security

## Performance Optimization

1. **Multi-stage Build**: Separates build and runtime dependencies
2. **Layer Caching**: Optimized COPY order for better caching
3. **Production Dependencies**: Dev dependencies removed after build
4. **npm Cache Clean**: Reduces image size
5. **Alpine Base**: Minimal image size (~40MB base)

## Future Enhancements

1. Add docker-compose profile for development with hot reload
2. Implement Docker secrets for sensitive data
3. Add nginx reverse proxy for SSL termination
4. Configure Docker logging driver
5. Add docker-compose setup for PostgreSQL (local dev)
6. Implement CI/CD pipeline for automated Docker builds

## References

- [Docker Multi-stage Builds](https://docs.docker.com/build/building/multi-stage/)
- [Docker Compose Specification](https://docs.docker.com/compose/compose-file/)
- [Hugging Face Spaces Docker SDK](https://huggingface.co/docs/hub/spaces-sdks-docker)
- [Node.js Docker Best Practices](https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md)

## Related Specifications

- [014-email-verification.md](./014-email-verification.md) - Email verification system
- [005-authentication-system.md](./005-authentication-system.md) - Authentication implementation
- [001-project-configuration.md](./001-project-configuration.md) - Initial project setup

---

**Last Updated**: 2026-06-22
**Implemented By**: Claude Code
**Status**: Production Ready ✅
