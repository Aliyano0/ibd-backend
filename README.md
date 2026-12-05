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

Backend API for Iqbal Book Depot e-commerce platform running on Hugging Face Spaces.

## Features

- ✅ RESTful API with Express.js
- ✅ PostgreSQL database with Prisma ORM
- ✅ JWT authentication with refresh tokens
- ✅ Email verification system
- ✅ File upload with Cloudinary
- ✅ Role-based access control (User/Admin)
- ✅ Product catalog management
- ✅ Shopping cart and orders
- ✅ Payment processing (COD, Bank Transfer)

## API Endpoints

Once deployed, the API will be available at: `https://your-space-name.hf.space/api/v1`

**Main Endpoints:**
- Health Check: `/api/v1/health`
- API Version: `/api/v1`
- Authentication: `/api/v1/auth/*`
- Products: `/api/v1/products`
- Cart: `/api/v1/cart`
- Orders: `/api/v1/orders`
- Admin: `/api/v1/admin/*`

## Environment Variables Required

Configure these in your Hugging Face Space Settings → Variables:

**Required:**
- `DATABASE_URL` - Neon PostgreSQL connection string (the **pooled** host — used at runtime)
- `DIRECT_URL` - Neon direct/unpooled connection string, i.e. the same host **without** `-pooler` (used by Prisma Migrate)
- `JWT_SECRET` - JWT signing secret (min 32 chars)
- `JWT_REFRESH_SECRET` - Refresh token secret (min 32 chars)

**Email (Recommended):** sent through Brevo's API (spec 062). Without a key nothing is sent.
- `BREVO_API_KEY` - Brevo API key (secret)
- `EMAIL_FROM` - From address, on a domain verified in Brevo
- `EMAIL_FROM_NAME` - Sender name (default: Iqbal Book Depot)
- `EMAIL_REPLY_TO` - Where customers' replies go (default: info@iqbalbookdepot.com)
- `ADMIN_EMAIL` - Inbox for new-order notices and alerts
- `BREVO_WEBHOOK_SECRET` - Secret for Brevo's delivery webhook

**File Upload (Recommended):**
- `CLOUDINARY_CLOUD_NAME` - Cloudinary cloud name
- `CLOUDINARY_API_KEY` - Cloudinary API key
- `CLOUDINARY_API_SECRET` - Cloudinary API secret

**Optional:**
- `FRONTEND_URL` - Frontend URL for CORS (default: http://localhost:3000)
- `PORT` - Server port (default: 5000, must match app_port above)
- `NODE_ENV` - Environment (default: production)
- `LOG_LEVEL` - Logging level (default: info)

## Tech Stack

- **Runtime:** Node.js 20 Alpine
- **Framework:** Express.js 5.2.1
- **Database:** PostgreSQL (Neon Serverless)
- **ORM:** Prisma 7.8.0
- **Authentication:** JWT with httpOnly cookies
- **Validation:** Zod 4.4.3
- **File Storage:** Cloudinary
- **Email:** Brevo transactional API

## Deployment on Hugging Face Spaces

See [HUGGINGFACE_DEPLOYMENT.md](./HUGGINGFACE_DEPLOYMENT.md) for detailed deployment instructions.

## Local Development

For local development with Docker:
```bash
./docker-run.sh
```

See [DOCKER.md](./DOCKER.md) for complete Docker documentation.

## Documentation

- [Complete Backend Documentation](./DOCUMENTATION.md) - Comprehensive API reference and developer guide
- [Product Requirements Document](./PRD.md) - Feature requirements and specifications
- [Docker Setup](./DOCKER.md) - Local development with Docker
- [Hugging Face Deployment](./HUGGINGFACE_DEPLOYMENT.md) - Production deployment guide
- [Feature Specifications](./specs/) - Detailed feature documentation

## Support

For issues or questions, please check the documentation or open an issue.

## License

MIT License
