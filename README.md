# Iqbal Book Depot Backend

Backend API for Iqbal Book Depot e-commerce platform.

## Tech Stack

- **Runtime:** Node.js 22.x LTS
- **Language:** TypeScript 6.0.3
- **Framework:** Express.js 5.2.1
- **Database:** Neon PostgreSQL (Serverless)
- **ORM:** Prisma 7.8.0
- **Authentication:** Better-auth 1.6.11 + JWT
- **Validation:** Zod 4.4.3

## Getting Started

### Prerequisites

- Node.js 22.x or higher
- npm or pnpm
- Neon PostgreSQL database

### Installation

1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Set up environment variables:
   ```bash
   cp .env.example .env
   ```
   Then edit `.env` with your actual values.

4. Set up Prisma:
   ```bash
   npm run prisma:generate
   npm run prisma:migrate
   ```

5. Start development server:
   ```bash
   npm run dev
   ```

The server will start at `http://localhost:5000`

## Available Scripts

- `npm run dev` - Start development server with hot reload
- `npm run build` - Build for production
- `npm run start` - Start production server
- `npm run test` - Run tests
- `npm run lint` - Check code quality
- `npm run format` - Format code

See `package.json` for all available scripts.

## API Documentation

API is available at: `http://localhost:5000/api/v1`

Health check: `http://localhost:5000/api/v1/health`

Detailed API documentation: See [FRONTEND_API_GUIDE.md](./FRONTEND_API_GUIDE.md)

## Project Structure

```
src/
├── config/         # Configuration files
├── controllers/    # Request handlers
├── services/       # Business logic
├── middleware/     # Express middleware
├── routes/         # Route definitions
├── utils/          # Utility functions
├── validators/     # Zod schemas
├── types/          # TypeScript types
├── jobs/           # Background jobs
├── app.ts          # Express app
└── server.ts       # Server entry point
```

## Environment Variables

See `.env.example` for all required environment variables.

## License

ISC
