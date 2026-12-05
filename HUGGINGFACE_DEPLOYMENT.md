# Hugging Face Spaces Deployment Guide

**Date:** 2026-06-22
**Platform:** Hugging Face Spaces (Docker SDK)
**Status:** Production Ready

## Overview

This guide walks you through deploying the IBD Backend API to Hugging Face Spaces using the Docker SDK. Hugging Face Spaces provides free hosting for Docker applications with persistent storage and environment variable management.

## Prerequisites

- Hugging Face account (free): https://huggingface.co/join
- Git installed locally
- Neon PostgreSQL database (free tier available)
- Brevo account with a verified sender domain (optional but recommended)
- Cloudinary account (optional but recommended)

## Deployment Steps

### Step 1: Prepare Your Code

1. **Ensure all files are ready:**
   ```bash
   cd /mnt/c/Study/ibd-backend

   # Check Docker setup
   ls -la Dockerfile docker-compose.yml

   # Verify README_HF.md exists
   ls -la README_HF.md
   ```

2. **Test locally first:**
   ```bash
   ./docker-run.sh
   ./docker-status.sh
   curl http://localhost:5000/api/v1/health
   ./docker-stop.sh
   ```

### Step 2: Create Hugging Face Space

1. **Go to Hugging Face:**
   - Visit: https://huggingface.co/spaces
   - Click "Create new Space"

2. **Configure Space:**
   - **Space name:** `ibd-backend` (or your preferred name)
   - **License:** MIT
   - **Select SDK:** Docker
   - **Space hardware:** CPU basic (free)
   - **Visibility:** Public or Private (your choice)

3. **Click "Create Space"**

### Step 3: Prepare Repository for Hugging Face

1. **Rename README for Hugging Face:**
   ```bash
   cd /mnt/c/Study/ibd-backend

   # Backup original README
   mv README.md README_LOCAL.md

   # Use Hugging Face README (contains required YAML frontmatter)
   cp README_HF.md README.md
   ```

2. **Verify README.md has correct frontmatter:**
   ```yaml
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
   ```

3. **Important: The `app_port: 5000` must match your Dockerfile EXPOSE port**

### Step 4: Push Code to Hugging Face

**Option A: Using Git (Recommended)**

1. **Add Hugging Face remote:**
   ```bash
   cd /mnt/c/Study/ibd-backend

   # Initialize git if not already done
   git init

   # Add Hugging Face remote
   git remote add hf https://huggingface.co/spaces/YOUR-USERNAME/ibd-backend
   ```

2. **Commit and push:**
   ```bash
   # Add files
   git add .

   # Commit
   git commit -m "Initial deployment to Hugging Face Spaces"

   # Push to Hugging Face
   git push hf main
   ```

**Option B: Using Hugging Face Web UI**

1. Go to your Space page
2. Click "Files" tab
3. Click "Add file" → "Upload files"
4. Upload all necessary files (Dockerfile, src/, package.json, etc.)

### Step 5: Configure Environment Variables

1. **Go to your Space Settings:**
   - Navigate to your Space
   - Click "Settings" tab
   - Scroll to "Variables and secrets" section

2. **Add Required Variables:**

   Click "New variable" for each:

   **Database (Required):**
   ```
   Name: DATABASE_URL
   Value: postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/db?sslmode=require
   ```

   ```
   Name: DIRECT_URL
   Value: postgresql://user:pass@ep-xxx.region.aws.neon.tech/db?sslmode=require
   ```

   > **These are two different Neon hostnames and both are required.** `DATABASE_URL`
   > is the pooled host (its hostname contains `-pooler`) and is what the running
   > application connects with. `DIRECT_URL` is the same host **without** `-pooler`
   > and is what Prisma Migrate uses. Copying one string into both is the common
   > mistake — see `.env.example` for the full explanation.

   **JWT Secrets (Required):**
   ```
   Name: JWT_SECRET
   Value: your-super-secret-key-min-32-chars-change-in-production
   ```

   ```
   Name: JWT_REFRESH_SECRET
   Value: your-refresh-secret-key-min-32-chars-change-in-production
   ```

   **Email (Recommended):** sent through Brevo's API. Without a key nothing is sent.
   ```
   Name: BREVO_API_KEY
   Value: your-brevo-api-key
   ```

   ```
   Name: EMAIL_FROM
   Value: noreply@iqbalbookdepot.com
   ```

   ```
   Name: ADMIN_EMAIL
   Value: the-shop-inbox@example.com
   ```

   ```
   Name: BREVO_WEBHOOK_SECRET
   Value: a-long-random-string
   ```

   **Cloudinary (Recommended):**
   ```
   Name: CLOUDINARY_CLOUD_NAME
   Value: your-cloud-name
   ```

   ```
   Name: CLOUDINARY_API_KEY
   Value: your-api-key
   ```

   ```
   Name: CLOUDINARY_API_SECRET
   Value: your-api-secret
   ```

   **Optional:**
   ```
   Name: FRONTEND_URL
   Value: https://your-frontend-url.com
   ```

   ```
   Name: NODE_ENV
   Value: production
   ```

   ```
   Name: LOG_LEVEL
   Value: info
   ```

3. **Mark sensitive variables as secrets:**
   - Check "Secret" checkbox for:
     - `JWT_SECRET`
     - `JWT_REFRESH_SECRET`
     - `DATABASE_URL`
     - `DIRECT_URL`
     - `BREVO_API_KEY`
     - `BREVO_WEBHOOK_SECRET`
     - `CLOUDINARY_API_SECRET`

### Step 6: Wait for Build

1. **Monitor build process:**
   - Go to your Space page
   - Click "Logs" tab
   - Watch build logs in real-time

2. **Build typically takes 2-5 minutes**
   - Installing dependencies
   - Generating Prisma client
   - Building TypeScript
   - Creating final image

3. **Wait for "Running" status**

### Step 7: Verify Deployment

1. **Find your Space URL:**
   - Format: `https://YOUR-USERNAME-ibd-backend.hf.space`
   - Displayed on your Space page

2. **Test health endpoint:**
   ```bash
   curl https://YOUR-USERNAME-ibd-backend.hf.space/api/v1/health
   ```

   Expected response:
   ```json
   {
     "status": "ok",
     "timestamp": "2026-06-22T..."
   }
   ```

3. **Test API version:**
   ```bash
   curl https://YOUR-USERNAME-ibd-backend.hf.space/api/v1
   ```

4. **Test registration:**
   ```bash
   curl -X POST https://YOUR-USERNAME-ibd-backend.hf.space/api/v1/auth/register \
     -H "Content-Type: application/json" \
     -d '{
       "email": "test@example.com",
       "password": "Test123!",
       "fullName": "Test User"
     }'
   ```

### Step 8: Update Frontend Configuration

Update your frontend to use the Hugging Face Space URL:

```bash
# In ibd-frontend/.env
NEXT_PUBLIC_API_URL=https://YOUR-USERNAME-ibd-backend.hf.space/api/v1
```

## Hugging Face Spaces Specifics

### Docker SDK Requirements

✅ **Your Dockerfile already meets HF requirements:**
- Uses standard Dockerfile format
- Exposes port 5000
- Runs as standard process (no special entrypoint needed)
- Health check included (optional but recommended)

### README.md Frontmatter (Required)

Your README.md MUST start with YAML frontmatter:

```yaml
---
title: Your App Name
emoji: 📚
colorFrom: blue
colorTo: green
sdk: docker
app_port: 5000
pinned: false
license: mit
---
```

**Important fields:**
- `sdk: docker` - Tells HF this is a Docker app
- `app_port: 5000` - Must match EXPOSE port in Dockerfile
- Other fields are for display/branding

### Persistent Storage

**Logs:** Configure log persistence in Settings → Persistent storage (optional)
- Mount point: `/app/logs`
- This keeps logs between restarts

**Database:** Use external database (Neon) - HF ephemeral storage resets on rebuild

### Hardware Options

**Free Tier (CPU basic):**
- 2 vCPU
- 16 GB RAM
- Sufficient for most use cases
- Goes to sleep after 48h inactivity

**Upgrade Options (Paid):**
- CPU upgraded: More resources, no sleep
- GPU: Not needed for this API

### Automatic Sleep

Free Spaces sleep after 48 hours of inactivity:
- First request wakes it up (~30 seconds)
- Subsequent requests are fast
- To prevent sleep: Upgrade to paid or use external ping service

## Troubleshooting

### Build Fails

**Check Logs:**
1. Go to Space → Logs
2. Look for error messages

**Common Issues:**
- Missing dependencies → Check package.json
- Prisma generation failed → Verify DATABASE_URL is set
- TypeScript errors → Run `npm run build` locally first

**Solution:**
```bash
# Test build locally first
docker build -t ibd-backend:test .

# If successful, push to HF
git push hf main
```

### Container Crashes on Startup

**Check environment variables:**
1. Settings → Variables
2. Verify all required variables are set
3. Check for typos in variable names

**Common causes:**
- Missing DATABASE_URL
- Missing JWT_SECRET
- Invalid database connection string
- Prisma migration needed

### Database Connection Fails

**Verify Neon database:**
1. Check DATABASE_URL format:
   ```
   postgresql://user:password@host.neon.tech/db?sslmode=require
   ```
2. Ensure database is accessible publicly
3. Verify credentials are correct

**Test connection:**
```bash
# From HF Space logs
docker logs <container-id> | grep "database"
```

### API Returns 502/503

**Possible causes:**
1. App crashed on startup
2. Wrong port exposed
3. Health check failing

**Check:**
- Logs show "Server listening on port 5000"
- README.md has `app_port: 5000`
- Dockerfile has `EXPOSE 5000`

### Email Not Sending

**Check logs for email errors:**
1. Go to Space → Logs
2. Search for "email"

**Verify:**
- `BREVO_API_KEY` is set
- `EMAIL_FROM` is on a domain verified in Brevo
- The reason for a failed send is in the `email_logs` table

### CORS Issues

**Set FRONTEND_URL:**
```
Name: FRONTEND_URL
Value: https://your-frontend.vercel.app
```

This enables CORS for your frontend domain.

## Updating Your Deployment

### Deploy Updates

**Using Git:**
```bash
cd /mnt/c/Study/ibd-backend

# Make changes to code
# ...

# Commit and push
git add .
git commit -m "Update: description of changes"
git push hf main

# Wait for automatic rebuild
```

**Hugging Face automatically:**
1. Detects changes
2. Rebuilds Docker image
3. Restarts container
4. Usually completes in 2-5 minutes

### Environment Variable Updates

1. Go to Settings → Variables
2. Edit variable
3. Click "Save"
4. Space will automatically restart

## Performance Optimization

### Database Query Optimization

Use connection pooling (already configured in Prisma):
```typescript
// prisma/schema.prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
```

### Caching Headers

Already implemented for static responses.

### Rate Limiting

Already configured in middleware (100 requests per minute).

### Log Management

Logs are ephemeral by default. To persist:
1. Settings → Persistent storage
2. Add mount point: `/app/logs`

## Cost Considerations

### Free Tier (Sufficient for Testing)

**Included:**
- Unlimited public Spaces
- CPU basic hardware
- 2 vCPU, 16 GB RAM
- Sleeps after 48h inactivity

**Limitations:**
- Automatic sleep
- Shared resources
- Public only (or 3 private Spaces)

### Paid Tiers (For Production)

**CPU upgrade ($0.75/hour):**
- No sleep
- Guaranteed resources
- Always-on availability

**Use cases for upgrade:**
- Production API
- High traffic
- Need 24/7 availability

## Security Considerations

### Environment Variables

✅ **Already secured:**
- Variables stored encrypted
- Secrets hidden from logs
- Not exposed in API responses

### Database Access

✅ **Using Neon with SSL:**
- Connection string includes `?sslmode=require`
- Encrypted connection
- Serverless with built-in security

### API Security

✅ **Already implemented:**
- JWT authentication
- HTTP-only cookies
- Rate limiting
- Input validation with Zod
- CORS configuration

### Additional Recommendations

1. **Use strong secrets:**
   - Generate with: `openssl rand -base64 32`
   - Different for each environment

2. **Monitor logs:**
   - Check regularly for suspicious activity
   - Set up alerts if available

3. **Keep dependencies updated:**
   - Regular npm updates
   - Security patches

## Monitoring and Maintenance

### Check Space Status

Visit: `https://huggingface.co/spaces/YOUR-USERNAME/ibd-backend`

**Status indicators:**
- 🟢 Running - Everything working
- 🟡 Building - Deploying updates
- 🔴 Error - Check logs

### View Logs

1. Go to your Space
2. Click "Logs" tab
3. Monitor real-time logs

### Restart Space

If needed:
1. Settings → Advanced
2. Click "Restart Space"
3. Wait for rebuild

## Connecting Frontend

### Update Frontend Environment

**In ibd-frontend:**
```bash
# .env.local or .env.production
NEXT_PUBLIC_API_URL=https://YOUR-USERNAME-ibd-backend.hf.space/api/v1
```

**In API client:**
```typescript
// lib/api-client.ts
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ||
  'https://YOUR-USERNAME-ibd-backend.hf.space/api/v1';
```

### Test Full Flow

1. Register user on frontend
2. Verify email received
3. Login to frontend
4. Test product browsing
5. Test cart and checkout

## Backup and Disaster Recovery

### Database Backups

**Neon provides:**
- Automatic backups
- Point-in-time recovery
- No additional setup needed

### Code Backups

**Recommended:**
1. Keep code in GitHub (primary)
2. Push to Hugging Face (deployment)
3. Regular git backups

### Recovery Process

If Space is deleted:
1. Create new Space
2. Push code again
3. Configure environment variables
4. Database persists (external)

## Advanced Configuration

### Custom Domain

Hugging Face Spaces doesn't support custom domains directly.

**Workaround:**
1. Use Cloudflare Workers or similar
2. Proxy requests to HF Space URL
3. Configure DNS for your domain

### Health Monitoring

Set up external monitoring:
- UptimeRobot (free)
- Better Uptime
- Pingdom

Monitor: `https://YOUR-USERNAME-ibd-backend.hf.space/api/v1/health`

### Scaling Considerations

**When to upgrade from HF Spaces:**
- Consistent high traffic (>100 requests/min)
- Need guaranteed uptime
- Need custom domains
- Need auto-scaling

**Migration options:**
- AWS ECS/Fargate
- Google Cloud Run
- DigitalOcean App Platform
- Your Docker setup works everywhere!

## Support and Resources

### Hugging Face Resources

- Docs: https://huggingface.co/docs/hub/spaces
- Docker SDK: https://huggingface.co/docs/hub/spaces-sdks-docker
- Community: https://discuss.huggingface.co

### Getting Help

1. Check Logs first
2. Review this guide
3. Test locally with Docker
4. Hugging Face community forum
5. GitHub issues

## Checklist

Use this checklist for deployment:

**Pre-deployment:**
- [ ] Code tested locally with Docker
- [ ] README_HF.md ready with correct frontmatter
- [ ] Neon database created and accessible
- [ ] Brevo API key ready
- [ ] Cloudinary credentials ready (optional)

**Deployment:**
- [ ] Hugging Face Space created
- [ ] Code pushed to Space
- [ ] All environment variables configured
- [ ] Secrets marked as secret
- [ ] Build completed successfully
- [ ] Space showing "Running" status

**Verification:**
- [ ] Health endpoint responding
- [ ] API version endpoint working
- [ ] Registration working
- [ ] Email verification sending
- [ ] Login working
- [ ] Product endpoints working
- [ ] Admin endpoints protected

**Post-deployment:**
- [ ] Frontend connected to API
- [ ] Full user flow tested
- [ ] Monitoring set up
- [ ] Logs reviewed
- [ ] Documentation updated

## Conclusion

Your IBD Backend is now running on Hugging Face Spaces! The deployment is:

✅ Free to start
✅ Automatically managed
✅ Scalable with paid tiers
✅ Easy to update
✅ Secure with environment variables
✅ Production-ready

Your API URL: `https://YOUR-USERNAME-ibd-backend.hf.space/api/v1`

For any issues, refer to the troubleshooting section or check Hugging Face documentation.
