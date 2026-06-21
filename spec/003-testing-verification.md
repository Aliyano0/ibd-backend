# 003 - Testing & Verification Guide

**Feature:** Testing the Boilerplate Setup
**Status:** 🔄 In Progress
**Date:** June 8, 2026
**Author:** Development Team

---

## Overview

This guide will help you install dependencies, start the development server, and verify that all the boilerplate code is working correctly.

---

## Step 1: Install Dependencies

### Core Production Dependencies

Run this command in PowerShell:

```powershell
npm install express@^5.2.1 prisma@^7.8.0 @prisma/client@^7.8.0 zod@^4.4.3 helmet@^8.1.0 cors@^2.8.6 express-rate-limit@^8.5.2 winston@^3.19.0 dotenv@^16.4.5 jsonwebtoken@^9.0.2
```

### Development Dependencies

```powershell
npm install -D @typescript-eslint/eslint-plugin@^8.17.0 @typescript-eslint/parser@^8.17.0 @types/cors@^2.8.17 @types/jsonwebtoken@^9.0.7 jest@^30.4.2 ts-jest@^29.4.11 @types/jest@^29.5.14 supertest@^7.2.2 @types/supertest@^6.0.2
```

### Verify Installation

```powershell
npm list --depth=0
```

You should see all the packages listed.

---

## Step 2: Environment Variables

✅ **Already configured!** Your `.env` file has been updated with:
- Database URL (Neon PostgreSQL)
- JWT secrets
- Port and API version
- Frontend URL for CORS
- Logging configuration

**⚠️ Important:** The JWT secrets in `.env` are for development only. Change them in production!

---

## Step 3: Create Logs Directory

```powershell
mkdir logs
```

This directory is needed for Winston logger to write log files.

---

## Step 4: Start Development Server

```powershell
npm run dev
```

**Expected Output:**
```
🚀 Iqbal Book Depot API Server Started
   environment: development
   port: 5000
   version: 1.0.0
   apiVersion: v1

📝 API available at: http://localhost:5000/api/v1
🏥 Health check: http://localhost:5000/api/v1/health
```

**If you see errors:**
- Check that all dependencies are installed
- Verify `.env` file exists and has correct values
- Check `logs/` directory exists

---

## Step 5: Test the API

### Test 1: Basic Health Check

**Using curl:**
```bash
curl http://localhost:5000/api/v1/health
```

**Using PowerShell:**
```powershell
Invoke-WebRequest -Uri "http://localhost:5000/api/v1/health" | Select-Object -ExpandProperty Content
```

**Expected Response:**
```json
{
  "success": true,
  "message": "Service is healthy",
  "data": {
    "status": "healthy",
    "timestamp": "2026-06-08T...",
    "uptime": 123.456,
    "environment": "development",
    "version": "1.0.0",
    "apiVersion": "v1"
  }
}
```

### Test 2: Database Health Check

**Using curl:**
```bash
curl http://localhost:5000/api/v1/health/db
```

**Using PowerShell:**
```powershell
Invoke-WebRequest -Uri "http://localhost:5000/api/v1/health/db" | Select-Object -ExpandProperty Content
```

**Expected Response:**
```json
{
  "success": true,
  "message": "Database connection is healthy",
  "data": {
    "status": "healthy",
    "database": "connected",
    "timestamp": "2026-06-08T..."
  }
}
```

**Note:** This will fail if Prisma schema hasn't been set up yet. That's expected!

### Test 3: 404 Error Handling

**Using curl:**
```bash
curl http://localhost:5000/api/v1/nonexistent
```

**Expected Response:**
```json
{
  "success": false,
  "message": "Route GET /api/v1/nonexistent not found",
  "error": {
    "code": "NOT_FOUND"
  }
}
```

✅ This confirms error handling is working!

---

## Step 6: Test with Postman/Thunder Client

### Import Collection

1. Open Postman or Thunder Client
2. Create a new collection: "IBD Backend"
3. Set base URL: `http://localhost:5000/api/v1`

### Create Requests

**1. Health Check**
- Method: GET
- URL: `{{baseUrl}}/health`
- Expected: 200 OK

**2. Database Health**
- Method: GET
- URL: `{{baseUrl}}/health/db`
- Expected: 200 OK or 503 (if no schema)

**3. Test 404**
- Method: GET
- URL: `{{baseUrl}}/invalid`
- Expected: 404 Not Found

---

## Step 7: Run Tests

**Note:** Tests won't fully work yet because Prisma schema isn't set up.

```powershell
npm run test
```

**Expected:** Health check integration test should pass.

---

## Step 8: Code Quality Checks

### Type Checking
```powershell
npm run type-check
```

**Expected:** No type errors (some Prisma-related errors are OK for now)

### Linting
```powershell
npm run lint
```

**Expected:** Should pass or show minor warnings

### Formatting
```powershell
npm run format:check
```

**Expected:** All files properly formatted

---

## Step 9: Check Logs

While the server is running, check the logs:

```powershell
Get-Content logs/combined.log
Get-Content logs/error.log
```

You should see:
- Server startup logs
- Request logs for each API call
- Any errors (if they occurred)

---

## Verification Checklist

Use this checklist to verify everything is working:

### ✅ Installation
- [ ] All dependencies installed successfully
- [ ] No npm install errors
- [ ] `node_modules/` folder exists and is populated

### ✅ Configuration
- [ ] `.env` file exists with all required variables
- [ ] `logs/` directory created
- [ ] TypeScript compilation works (`npm run type-check`)

### ✅ Server Startup
- [ ] Server starts without errors (`npm run dev`)
- [ ] Server listens on port 5000
- [ ] Logs show successful startup message

### ✅ Health Checks
- [ ] GET `/api/v1/health` returns 200 OK
- [ ] Response has correct structure
- [ ] GET `/api/v1/health/db` returns response (may be error if no schema)

### ✅ Error Handling
- [ ] Invalid routes return 404
- [ ] Error response has correct format
- [ ] Errors are logged to `logs/error.log`

### ✅ Code Quality
- [ ] TypeScript compilation succeeds
- [ ] ESLint passes or shows expected warnings
- [ ] Prettier formatting is correct

### ✅ File Structure
- [ ] All folders exist in `src/`
- [ ] All boilerplate files created
- [ ] Path aliases work (no import errors)

---

## Common Issues & Solutions

### Issue: "Cannot find module '@utils/...' "

**Cause:** Path aliases not resolving

**Solution:**
```powershell
# Rebuild the project
npm run build

# Restart your IDE/editor
# Restart TypeScript server in VSCode: Ctrl+Shift+P → "Restart TS Server"
```

### Issue: "EADDRINUSE: Port 5000 is already in use"

**Cause:** Another process is using port 5000

**Solution:**
```powershell
# Change port in .env
PORT=5001

# Or kill the process using port 5000
Get-Process -Id (Get-NetTCPConnection -LocalPort 5000).OwningProcess | Stop-Process
```

### Issue: "Cannot connect to database"

**Cause:** Prisma schema not set up yet

**Solution:** This is expected! Database will work after we create the Prisma schema in the next step.

### Issue: Winston logging errors

**Cause:** `logs/` directory doesn't exist

**Solution:**
```powershell
mkdir logs
```

### Issue: Module resolution errors in tests

**Cause:** Jest path aliases not configured

**Solution:** Already configured in `jest.config.js`. Try:
```powershell
npm install
npm run test
```

---

## Manual Testing Script

Here's a PowerShell script to test all endpoints:

```powershell
# Save this as test-api.ps1

Write-Host "Testing Iqbal Book Depot Backend API" -ForegroundColor Green
Write-Host "=====================================" -ForegroundColor Green
Write-Host ""

$baseUrl = "http://localhost:5000/api/v1"

# Test 1: Health Check
Write-Host "Test 1: Health Check" -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/health"
    Write-Host "✅ Status: $($response.StatusCode)" -ForegroundColor Green
    Write-Host $response.Content
} catch {
    Write-Host "❌ Failed: $($_.Exception.Message)" -ForegroundColor Red
}
Write-Host ""

# Test 2: Database Health
Write-Host "Test 2: Database Health Check" -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/health/db"
    Write-Host "✅ Status: $($response.StatusCode)" -ForegroundColor Green
    Write-Host $response.Content
} catch {
    Write-Host "⚠️ Expected failure (no schema yet): $($_.Exception.Message)" -ForegroundColor Yellow
}
Write-Host ""

# Test 3: 404 Error
Write-Host "Test 3: 404 Error Handling" -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/nonexistent"
} catch {
    if ($_.Exception.Response.StatusCode -eq 404) {
        Write-Host "✅ 404 error handled correctly" -ForegroundColor Green
    } else {
        Write-Host "❌ Unexpected error" -ForegroundColor Red
    }
}
Write-Host ""

Write-Host "Testing Complete!" -ForegroundColor Green
```

Run it with:
```powershell
.\test-api.ps1
```

---

## Next Steps After Verification

Once all tests pass:

1. ✅ **Boilerplate Verified** - Structure is working
2. 🔄 **Next: Prisma Schema** - Set up database models
3. 🔄 **Next: Authentication** - Implement auth system
4. 🔄 **Next: Features** - Build product, cart, order modules

---

## Performance Baseline

After testing, note these metrics for future comparison:

**Startup Time:**
- Time from `npm run dev` to server ready: ~2-3 seconds

**Response Times (initial):**
- Health check: < 50ms
- Database check: < 100ms
- 404 response: < 10ms

**Memory Usage:**
- Initial: ~50-80 MB
- After 100 requests: ~80-120 MB

---

## Troubleshooting Commands

```powershell
# Check Node.js version
node --version
# Should be v22.x or higher

# Check npm version
npm --version

# Check if server is running
Get-NetTCPConnection -LocalPort 5000

# View logs in real-time
Get-Content logs/combined.log -Wait

# Clean install
Remove-Item node_modules -Recurse -Force
Remove-Item package-lock.json
npm install

# Rebuild TypeScript
npm run build
```

---

## Success Criteria

✅ **All checks passed if:**
1. Server starts without errors
2. Health check endpoint returns 200
3. Error handling works (404 returns correct format)
4. Logs are being written
5. No TypeScript compilation errors
6. Code quality checks pass

**Status:** Ready for Prisma schema setup!

---

**Last Updated:** June 8, 2026
**Status:** 🔄 Testing in Progress
