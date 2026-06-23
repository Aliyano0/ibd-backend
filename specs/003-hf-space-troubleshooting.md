# HF Space 404 Troubleshooting Guide

## Issue: Health Endpoint Returns 404

If you're getting a 404 error when accessing `https://your-space.hf.space/api/v1/health`, follow these debugging steps.

---

## ✅ Verified: Local Production Build Works

The production build has been tested locally and works correctly:
- Server starts successfully
- Health endpoint responds with 200 OK
- All routes are properly configured
- Database connects successfully

**This means the issue is with the HF Space deployment, not the code.**

---

## Step 1: Check HF Space Status

1. Go to: https://huggingface.co/spaces/ibd-landhi/ibd-backend
2. Check the status indicator at the top:
   - **"Building"** - Wait for build to complete
   - **"Running"** - Space is active
   - **"Runtime Error"** - Check logs for errors
   - **"Stopped"** - Space needs to be restarted

---

## Step 2: Check Build Logs

1. Go to your Space page
2. Click on "Logs" tab (or "App" tab and scroll down)
3. Look for errors during Docker build or startup

**Common errors to look for:**
```
Error: Cannot find module
Error: Missing environment variable
Database connection failed
Port already in use
```

---

## Step 3: Verify Environment Variables

Go to Space Settings → Variables and ensure these are set:

### Critical Variables (Required)
```bash
DATABASE_URL=postgresql://...           # Neon PostgreSQL URL
DIRECT_URL=postgresql://...             # Neon direct connection
JWT_SECRET=<32+ character string>       # Production secret
JWT_REFRESH_SECRET=<32+ character string> # Production secret
NODE_ENV=production
PORT=5000                               # Must match app_port in README.md
```

### Important Variables (Recommended)
```bash
FRONTEND_URL=https://ibd-frontend-tau.vercel.app
SENDGRID_API_KEY=SG.xxx                # For emails
CLOUDINARY_CLOUD_NAME=xxx              # For images
CLOUDINARY_API_KEY=xxx
CLOUDINARY_API_SECRET=xxx
```

**⚠️ If any critical variable is missing, the app will crash on startup.**

---

## Step 4: Test HF Space Endpoints

Once the space shows "Running" status, test these URLs:

### Root Endpoint (Should return 404 with proper error)
```bash
curl https://ibd-landhi-ibd-backend.hf.space/
```

Expected:
```json
{
  "success": false,
  "message": "Route not found: GET /",
  "error": {
    "code": "NOT_FOUND"
  }
}
```

### Health Check (Should return 200 OK)
```bash
curl https://ibd-landhi-ibd-backend.hf.space/api/v1/health
```

Expected:
```json
{
  "success": true,
  "message": "Service is healthy",
  "data": {
    "status": "healthy",
    "timestamp": "2026-06-23T...",
    "uptime": 123.456,
    "environment": "production",
    "version": "1.0.0",
    "apiVersion": "v1"
  }
}
```

### Products Endpoint (Should return 200 OK)
```bash
curl https://ibd-landhi-ibd-backend.hf.space/api/v1/products
```

---

## Step 5: Common Issues and Solutions

### Issue 1: Space Shows "Runtime Error"

**Cause:** App crashed during startup

**Solution:**
1. Check logs for the specific error
2. Most common: Missing DATABASE_URL or other required env vars
3. Fix: Add the missing environment variable
4. The space will automatically rebuild

### Issue 2: Space is "Sleeping"

**Cause:** Private spaces on free tier may go to sleep after inactivity

**Solution:**
1. Click "Restart Space" button
2. Or make a request to wake it up (may take 30-60 seconds)

### Issue 3: 502 Bad Gateway

**Cause:** App started but crashed or isn't listening on correct port

**Solution:**
1. Verify `PORT=5000` in environment variables
2. Check `app_port: 5000` in README.md header
3. Verify Dockerfile EXPOSE 5000

### Issue 4: Database Connection Failed

**Cause:** DATABASE_URL is incorrect or Neon database is paused

**Solution:**
1. Go to Neon dashboard: https://console.neon.tech
2. Check if database is active (not paused)
3. Copy the correct DATABASE_URL
4. Update in HF Space environment variables

### Issue 5: CORS Errors from Frontend

**Cause:** FRONTEND_URL not set or incorrect

**Solution:**
1. Set `FRONTEND_URL=https://ibd-frontend-tau.vercel.app`
2. Restart the space
3. The backend is configured to accept requests from this URL

---

## Step 6: Force Rebuild

If the space is stuck or not updating:

1. Make a small change to README.md (add a space)
2. Commit and push:
   ```bash
   git add README.md
   git commit -m "Trigger rebuild"
   git push space main
   ```
3. HF Space will automatically rebuild

---

## Step 7: Check Dockerfile Configuration

Verify these settings in the repository:

### README.md Header (Lines 1-10)
```yaml
---
title: IBD Backend API
emoji: 📚
colorFrom: blue
colorTo: green
sdk: docker              # ✓ Correct
app_port: 5000          # ✓ Must match PORT env var
pinned: false
license: mit
---
```

### Dockerfile (Lines 44-54)
```dockerfile
ENV NODE_ENV=production
EXPOSE 5000              # ✓ Must match app_port
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:5000/api/v1/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"
CMD ["node", "dist/server.js"]
```

---

## Step 8: Access Space Logs Directly

To see real-time logs:

1. Go to your Space page
2. Click the "Logs" tab
3. Look for startup messages:
   ```
   🚀 Iqbal Book Depot API Server Started
   📝 API available at: http://localhost:5000/api/v1
   🏥 Health check: http://localhost:5000/api/v1/health
   ```

If you see these messages, the server started successfully.

---

## Quick Diagnostic Checklist

Run through this checklist:

- [ ] Space status is "Running" (not Building, Stopped, or Error)
- [ ] DATABASE_URL is set in environment variables
- [ ] JWT_SECRET is set (min 32 characters)
- [ ] JWT_REFRESH_SECRET is set (min 32 characters)
- [ ] PORT=5000 is set (or not set, defaults to 5000)
- [ ] NODE_ENV=production is set
- [ ] Build logs show "Server Started" message
- [ ] No errors in the logs
- [ ] Root URL returns 404 (proves Express is running)
- [ ] Health endpoint returns 200 OK

---

## Expected Behavior

### Working Space
When everything is configured correctly:

1. **Build Phase:** (~5 minutes)
   - Docker image builds successfully
   - TypeScript compiles
   - Prisma generates client
   - No build errors

2. **Startup Phase:** (~10 seconds)
   - Database connects
   - Server starts on port 5000
   - Health check passes

3. **Runtime:**
   - Health endpoint: 200 OK
   - Root endpoint: 404 with JSON error
   - API endpoints: Working as expected

### Failed Space
If something is wrong:

1. **Build Phase:**
   - npm install fails
   - TypeScript errors
   - Prisma generate fails

2. **Startup Phase:**
   - "Database connection failed"
   - "Port already in use"
   - Missing environment variable errors
   - App crashes immediately

3. **Runtime:**
   - All endpoints return 502 Bad Gateway
   - Or space shows "Runtime Error"

---

## Getting Help

If you've followed all steps and still getting 404:

1. **Share these details:**
   - Space status (Building/Running/Error)
   - Last 50 lines of build logs
   - Last 50 lines of runtime logs
   - Screenshot of environment variables (hide secrets)

2. **Check these URLs and share results:**
   ```bash
   # Root endpoint
   curl https://ibd-landhi-ibd-backend.hf.space/

   # Health check
   curl https://ibd-landhi-ibd-backend.hf.space/api/v1/health

   # Products
   curl https://ibd-landhi-ibd-backend.hf.space/api/v1/products
   ```

---

## Next Steps After Fixing

Once the health endpoint works:

1. Test all critical endpoints
2. Update Vercel frontend environment variables
3. Test frontend-backend connection
4. Verify CORS is working (no errors in browser console)
5. Test user registration and login flows

---

**Last Updated:** 2026-06-23
**Status:** Production build verified working locally
