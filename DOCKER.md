# Docker Setup for IBD Backend

This directory contains Docker configuration for running the Iqbal Book Depot backend in a containerized environment.

## Prerequisites

- Docker installed (version 20.10+)
- Docker Compose installed (version 2.0+)
- `.env` file with required environment variables

## Quick Start

### 1. Prepare Environment Variables

Copy the `.env.example` to `.env` and fill in your actual values:

```bash
cp .env.example .env
```

Make sure to set these critical variables:
- `DATABASE_URL` - Your Neon PostgreSQL connection string
- `JWT_SECRET` - Strong secret for JWT tokens
- `JWT_REFRESH_SECRET` - Strong secret for refresh tokens
- `BREVO_API_KEY`, `EMAIL_FROM` - email through Brevo (without a key nothing is sent)
- `CLOUDINARY_*` - Cloudinary credentials

### 2. Build the Docker Image

```bash
docker-compose build
```

Or build directly:

```bash
docker build -t ibd-backend:latest .
```

### 3. Run the Container

Using Docker Compose (recommended):

```bash
docker-compose up -d
```

Using Docker directly:

```bash
docker run -d \
  --name ibd-backend \
  --env-file .env \
  -p 5000:5000 \
  ibd-backend:latest
```

### 4. Verify the Container is Running

Check container status:

```bash
docker-compose ps
```

Check logs:

```bash
docker-compose logs -f ibd-backend
```

Test the API:

```bash
curl http://localhost:5000/api/v1/health
```

## Docker Commands Reference

### Building

```bash
# Build with docker-compose
docker-compose build

# Build with specific tag
docker build -t ibd-backend:v1.0.0 .

# Build without cache
docker-compose build --no-cache
```

### Running

```bash
# Start services
docker-compose up -d

# Start with logs
docker-compose up

# Stop services
docker-compose down

# Restart services
docker-compose restart
```

### Monitoring

```bash
# View logs
docker-compose logs -f

# View specific service logs
docker-compose logs -f ibd-backend

# Check container status
docker-compose ps

# View resource usage
docker stats ibd-backend
```

### Maintenance

```bash
# Execute command in running container
docker-compose exec ibd-backend sh

# Run Prisma migrations
docker-compose exec ibd-backend npx prisma migrate deploy

# Generate Prisma client
docker-compose exec ibd-backend npx prisma generate

# View database with Prisma Studio
docker-compose exec ibd-backend npx prisma studio
```

### Cleanup

```bash
# Stop and remove containers
docker-compose down

# Remove containers and volumes
docker-compose down -v

# Remove unused images
docker image prune -a
```

## Container Details

### Image Structure

The Docker image uses a **multi-stage build**:

1. **Base Stage**: Installs dependencies and builds TypeScript
2. **Production Stage**: Contains only production dependencies and built code

### Image Size Optimization

- Uses `node:20-alpine` for smaller image size
- Multi-stage build removes dev dependencies
- `.dockerignore` excludes unnecessary files
- Production-only npm install

### Health Check

The container includes a health check that:
- Runs every 30 seconds
- Times out after 10 seconds
- Allows 40 seconds for startup
- Checks the `/api/v1/health` endpoint

View health status:

```bash
docker inspect --format='{{.State.Health.Status}}' ibd-backend
```

## Environment Variables

The container requires these environment variables (see `.env.example`):

**Required:**
- `DATABASE_URL` - PostgreSQL connection string
- `JWT_SECRET` - JWT signing secret
- `JWT_REFRESH_SECRET` - Refresh token secret

**Optional:**
- `PORT` - Server port (default: 5000)
- `NODE_ENV` - Environment (default: production)
- `FRONTEND_URL` - Frontend URL for CORS
- `EMAIL_*` - Email service configuration
- `CLOUDINARY_*` - Cloudinary configuration
- `LOG_LEVEL` - Logging level (default: info)

## Volumes

The docker-compose configuration mounts:

- `./logs:/app/logs` - Persistent log files

## Networking

The container exposes:
- Port `5000` - HTTP API server

## Production Deployment

### Using Docker Hub

1. **Build and tag:**
   ```bash
   docker build -t your-username/ibd-backend:latest .
   ```

2. **Push to Docker Hub:**
   ```bash
   docker push your-username/ibd-backend:latest
   ```

3. **Deploy on server:**
   ```bash
   docker pull your-username/ibd-backend:latest
   docker-compose up -d
   ```

### Using Container Registry

For AWS ECR, Google Container Registry, or Azure Container Registry:

1. **Authenticate:**
   ```bash
   # AWS ECR example
   aws ecr get-login-password --region region | docker login --username AWS --password-stdin aws_account_id.dkr.ecr.region.amazonaws.com
   ```

2. **Tag and push:**
   ```bash
   docker tag ibd-backend:latest aws_account_id.dkr.ecr.region.amazonaws.com/ibd-backend:latest
   docker push aws_account_id.dkr.ecr.region.amazonaws.com/ibd-backend:latest
   ```

## Troubleshooting

### Container won't start

1. **Check logs:**
   ```bash
   docker-compose logs ibd-backend
   ```

2. **Verify environment variables:**
   ```bash
   docker-compose config
   ```

3. **Check database connectivity:**
   ```bash
   docker-compose exec ibd-backend npx prisma db pull
   ```

### Database connection issues

1. **Verify DATABASE_URL format:**
   ```
   postgresql://user:password@host:5432/database?sslmode=require
   ```

2. **Check if database is accessible from container:**
   ```bash
   docker-compose exec ibd-backend sh
   nc -zv your-db-host 5432
   ```

### Port already in use

Change the port mapping in `docker-compose.yml`:
```yaml
ports:
  - "5001:5000"  # Use port 5001 instead
```

### Build fails

1. **Clear Docker cache:**
   ```bash
   docker-compose build --no-cache
   ```

2. **Check Dockerfile syntax:**
   ```bash
   docker build --no-cache -t ibd-backend:test .
   ```

### Prisma issues

1. **Regenerate Prisma client:**
   ```bash
   docker-compose exec ibd-backend npx prisma generate
   ```

2. **Run migrations:**
   ```bash
   docker-compose exec ibd-backend npx prisma migrate deploy
   ```

## Security Considerations

1. **Never commit `.env` file** - Contains sensitive credentials
2. **Use secrets management** - For production, use Docker secrets or vault
3. **Regular updates** - Keep base image and dependencies updated
4. **Non-root user** - Consider adding a non-root user (future enhancement)
5. **Security scanning** - Run `docker scan ibd-backend:latest`

## Performance Tuning

### Resource Limits

Add resource limits in `docker-compose.yml`:

```yaml
services:
  ibd-backend:
    deploy:
      resources:
        limits:
          cpus: '1'
          memory: 512M
        reservations:
          cpus: '0.5'
          memory: 256M
```

### Node.js Memory

Set Node.js memory limit:

```yaml
environment:
  NODE_OPTIONS: --max-old-space-size=4096
```

## CI/CD Integration

### GitHub Actions Example

```yaml
name: Build and Push Docker Image

on:
  push:
    branches: [main]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - name: Build Docker image
        run: docker build -t ibd-backend:${{ github.sha }} .
      - name: Push to registry
        run: docker push ibd-backend:${{ github.sha }}
```

## Support

For issues or questions:
1. Check container logs: `docker-compose logs -f`
2. Review this documentation
3. Check Docker and Docker Compose versions
4. Verify environment variables are set correctly
