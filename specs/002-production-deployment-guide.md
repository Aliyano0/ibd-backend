# 002 - Production Deployment Guide

**Date:** 2026-06-23
**Purpose:** Configure private Hugging Face Space backend to connect with Vercel frontend

---

## Overview

This guide explains how to deploy the IBD backend to a private Hugging Face Space and connect it to the Vercel-hosted frontend.

---

## Backend Deployment (Hugging Face Space)

### 1. Hugging Face Space Configuration

**Space Details:**
- **Type:** Docker SDK
- **Port:** 5000
- **Visibility:** Private
- **Repository:** https://huggingface.co/spaces/ibd-landhi/ibd-backend

### 2. Required Environment Variables

Go to your Space Settings → Variables and add these environment variables:

#### Essential Variables

```bash
# Frontend URL (CRITICAL for CORS)
FRONTEND_URL=https://ibd-frontend-tau.vercel.app

# API Configuration
NODE_ENV=production
PORT=5000
API_VERSION=v1

# Database (Neon PostgreSQL)
DATABASE_URL=postgresql://neondb_owner:npg_F5lESMuY1NTP@ep-holy-pond-aofm6mcb.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
DIRECT_URL=postgresql://neondb_owner:npg_F5lESMuY1NTP@ep-holy-pond-aofm6mcb.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require

# JWT Secrets (USE STRONG SECRETS IN PRODUCTION)
JWT_SECRET=your-production-jwt-secret-min-32-chars
JWT_REFRESH_SECRET=your-production-refresh-secret-min-32-chars
JWT_ACCESS_TOKEN_EXPIRY=15m
JWT_REFRESH_TOKEN_EXPIRY=7d

# Better-auth Configuration
BETTER_AUTH_SECRET=your-production-auth-secret-min-32-chars
BETTER_AUTH_URL=https://ibd-landhi-ibd-backend.hf.space

# Email Service (SendGrid)
EMAIL_HOST=smtp.sendgrid.net
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=apikey
EMAIL_PASSWORD=your-sendgrid-api-key
EMAIL_SERVICE=sendgrid
EMAIL_FROM=your-email@example.com
EMAIL_FROM_NAME=Iqbal Book Depot
SENDGRID_API_KEY=your-sendgrid-api-key

# File Storage (Cloudinary)
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
CLOUDINARY_URL=cloudinary://api-key:api-secret@cloud-name

# Rate Limiting
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=100
AUTH_RATE_LIMIT_MAX_REQUESTS=5

# Business Information (for invoices)
BUSINESS_NAME=Iqbal Book Depot
BUSINESS_ADDRESS=123 Main Street Landhi 6, Karachi, Pakistan
BUSINESS_PHONE=+92-xxx-xxxxxxx
BUSINESS_EMAIL=info@iqbalbookdepot.com

# Logging
LOG_LEVEL=info
LOG_FILE_PATH=./logs
```

#### Security Notes

⚠️ **IMPORTANT:** Replace all secrets with production values:
- Generate new JWT secrets (min 32 characters, use: `openssl rand -base64 32`)
- Use real SendGrid API key
- Use real Cloudinary credentials
- Never commit these values to git

---

## Frontend Configuration (Vercel)

### 1. Vercel Environment Variables

Go to your Vercel project → Settings → Environment Variables and add:

```bash
# Backend API URL (your HF Space URL)
NEXT_PUBLIC_API_URL=https://ibd-landhi-ibd-backend.hf.space/api/v1
NEXT_PUBLIC_API_TIMEOUT=30000
```

### 2. Deploy Frontend

After adding environment variables:
1. Go to Vercel Dashboard → Deployments
2. Click "Redeploy" on the latest deployment
3. Select "Use existing Build Cache" = No
4. Click "Redeploy"

---

## CORS Configuration

The backend is configured to accept requests from:
- ✅ `http://localhost:3000` (local development)
- ✅ `http://localhost:3001` (local development alt port)
- ✅ `https://ibd-frontend-tau.vercel.app` (production frontend)
- ✅ Custom URL from `FRONTEND_URL` env variable

**File:** `src/app.ts` (lines 46-68)

If you change your Vercel domain, update:
1. The `allowedOrigins` array in `src/app.ts`
2. Push changes to HF Space
3. Update `FRONTEND_URL` in HF Space environment variables

---

## Deployment Steps

### Backend (HF Space)

1. **Commit and push changes:**
   ```bash
   git add .
   git commit -m "Configure CORS for production Vercel frontend"
   git push space main
   ```

2. **Wait for build:**
   - HF Space will automatically rebuild the Docker image
   - Check build logs in HF Space UI
   - Wait for "Running" status

3. **Verify deployment:**
   ```bash
   curl https://ibd-landhi-ibd-backend.hf.space/api/v1/health
   ```

   Should return:
   ```json
   {
     "success": true,
     "message": "API is running",
     "data": {
       "service": "ibd-backend",
       "version": "1.0.0",
       "environment": "production",
       "database": "connected"
     }
   }
   ```

### Frontend (Vercel)

1. **Update environment variables** (as shown above)
2. **Redeploy** through Vercel dashboard
3. **Test the connection:**
   - Visit https://ibd-frontend-tau.vercel.app
   - Open browser console
   - Check for API requests to HF Space
   - Verify no CORS errors

---

## Testing the Connection

### 1. Health Check
```bash
curl https://ibd-landhi-ibd-backend.hf.space/api/v1/health
```

### 2. Categories API
```bash
curl https://ibd-landhi-ibd-backend.hf.space/api/v1/categories
```

### 3. Products API
```bash
curl https://ibd-landhi-ibd-backend.hf.space/api/v1/products?limit=5
```

### 4. Test from Frontend
Open your Vercel frontend and check:
- Products page loads
- Categories display
- Search works
- No CORS errors in browser console

---

## Troubleshooting

### CORS Errors

**Problem:** `Access-Control-Allow-Origin` errors in browser console

**Solution:**
1. Verify `FRONTEND_URL` in HF Space matches your Vercel domain exactly
2. Check HF Space logs for CORS rejections
3. Ensure Vercel domain is in `allowedOrigins` array in `src/app.ts`

### 502 Bad Gateway

**Problem:** HF Space returns 502 error

**Solution:**
1. Check HF Space is in "Running" state
2. Review build logs for errors
3. Verify all required environment variables are set
4. Check database connection (DATABASE_URL)

### Authentication Issues

**Problem:** JWT tokens not working

**Solution:**
1. Verify JWT_SECRET is set in HF Space
2. Check BETTER_AUTH_URL points to HF Space URL
3. Ensure credentials: true in CORS config
4. Verify cookies are being sent from frontend

### Database Connection Failed

**Problem:** "Database connection failed" in health check

**Solution:**
1. Verify DATABASE_URL is correct
2. Check Neon database is active (not paused)
3. Ensure SSL mode is enabled: `?sslmode=require`
4. Test connection from HF Space logs

---

## Security Checklist

Before going to production:

- [ ] Change all JWT secrets to production values
- [ ] Update SendGrid API key
- [ ] Update Cloudinary credentials
- [ ] Set NODE_ENV=production
- [ ] Enable rate limiting
- [ ] Review CORS allowed origins
- [ ] Test all authentication flows
- [ ] Verify email verification works
- [ ] Check database backups are enabled
- [ ] Monitor HF Space logs for errors

---

## Monitoring

### Health Check Endpoint

Monitor backend availability:
```bash
# Add to uptime monitoring service (UptimeRobot, Pingdom, etc.)
https://ibd-landhi-ibd-backend.hf.space/api/v1/health
```

### Database Monitoring

- Neon dashboard: Check connection count, query performance
- Enable query insights in Neon console
- Set up alerts for connection limits

### Application Logs

- View logs in HF Space UI → Logs tab
- Look for errors, warnings, and performance issues
- Monitor API response times

---

## URLs Reference

| Service | URL |
|---------|-----|
| Backend API | https://ibd-landhi-ibd-backend.hf.space/api/v1 |
| Frontend | https://ibd-frontend-tau.vercel.app |
| Health Check | https://ibd-landhi-ibd-backend.hf.space/api/v1/health |
| HF Space Admin | https://huggingface.co/spaces/ibd-landhi/ibd-backend |
| Vercel Dashboard | https://vercel.com/dashboard |
| Neon Dashboard | https://console.neon.tech |

---

## Next Steps

After successful deployment:

1. **Test all features end-to-end:**
   - Registration and login
   - Product browsing
   - Cart functionality
   - Order placement
   - Admin panel (if applicable)

2. **Set up monitoring:**
   - Uptime monitoring for health endpoint
   - Error tracking (Sentry)
   - Performance monitoring

3. **Configure custom domain (optional):**
   - Add custom domain in Vercel
   - Update CORS configuration
   - Update FRONTEND_URL in HF Space

4. **Enable analytics:**
   - Vercel Analytics
   - Google Analytics
   - User behavior tracking

---

**Document Version:** 1.0
**Last Updated:** 2026-06-23
**Deployment Status:** Ready for production
