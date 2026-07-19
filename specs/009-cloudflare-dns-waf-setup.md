# 009 - Cloudflare DNS & WAF Setup (Backend)

## Overview
This document outlines the setup of Cloudflare DNS and Web Application Firewall (WAF) to protect and optimize the IBD backend API. Cloudflare will act as a reverse proxy, providing DDoS protection, WAF, rate limiting, and CDN capabilities.

## Architecture

```
Client → Cloudflare DNS/WAF → Backend API
                ↓
        - DDoS Protection
        - WAF Rules
        - Rate Limiting
        - SSL/TLS Termination
        - IP Reputation Filtering
```

## Prerequisites

1. Domain name for backend API (e.g., `api.yourdomain.com`)
2. Cloudflare account (Free or paid tier)
3. Backend deployed and accessible via IP or origin domain

## Cloudflare Setup

### 1. Add Site to Cloudflare

1. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com/)
2. Click "Add a Site"
3. Enter your domain name
4. Select a plan (Free tier is sufficient for MVP)
5. Cloudflare will scan existing DNS records

### 2. Update Nameservers

Update your domain registrar's nameservers to Cloudflare's nameservers:
- Example: `ns1.cloudflare.com` and `ns2.cloudflare.com`
- Wait for DNS propagation (can take 24-48 hours)

### 3. DNS Configuration

Create an A or CNAME record for your backend API:

```
Type: A (or CNAME)
Name: api (or @ for root domain)
Content: <your-backend-server-ip>
Proxy status: Proxied (orange cloud) ✓
TTL: Auto
```

**Important**: The "Proxied" status (orange cloud) must be enabled for WAF to work.

### 4. SSL/TLS Configuration

Navigate to **SSL/TLS** → **Overview**:

**Recommended Setting**: `Full (strict)`
- Encrypts traffic between Cloudflare and your origin server
- Requires valid SSL certificate on origin server

**For testing**: `Full` (if you have self-signed certificate)

**Never use**: `Flexible` (insecure - no encryption to origin)

#### SSL/TLS Settings:
- **Always Use HTTPS**: ON
- **Minimum TLS Version**: TLS 1.2
- **Opportunistic Encryption**: ON
- **TLS 1.3**: ON
- **Automatic HTTPS Rewrites**: ON

### 5. WAF Configuration

Navigate to **Security** → **WAF**:

#### Managed Rules
Enable these rulesets:
1. **Cloudflare Managed Ruleset** - Essential protections
2. **Cloudflare OWASP Core Ruleset** - OWASP Top 10 protection
3. **Cloudflare Exposed Credentials Check** - Checks for leaked credentials

#### Custom WAF Rules

Create these custom rules under **Security** → **WAF** → **Custom rules**:

**Rule 1: Block Known Bad Bots**
```
(cf.bot_management.score lt 30)
Action: Block
```

**Rule 2: Rate Limit API Endpoints**
```
(http.request.uri.path contains "/api/")
Action: Rate Limit (100 requests per minute)
```

**Rule 3: Block Countries (if needed)**
```
(ip.geoip.country in {"CN" "RU"})
Action: Block or Challenge
```
*Adjust based on your target audience*

**Rule 4: Protect Admin Endpoints**
```
(http.request.uri.path contains "/api/admin")
Action: JS Challenge
```

**Rule 5: Block SQL Injection Attempts**
```
(http.request.uri.query contains "' OR '1'='1" or http.request.uri.query contains "UNION SELECT")
Action: Block
```

### 6. Rate Limiting

Navigate to **Security** → **Rate Limiting Rules**:

**API Rate Limit:**
```
If incoming requests match:
  - Field: URI Path
  - Operator: contains
  - Value: /api/

Then:
  - Requests: 100
  - Period: 60 seconds
  - Action: Block
  - Duration: 60 seconds
```

**Authentication Endpoints:**
```
If incoming requests match:
  - Field: URI Path
  - Operator: contains
  - Value: /api/auth/

Then:
  - Requests: 10
  - Period: 60 seconds
  - Action: Block
  - Duration: 600 seconds (10 minutes)
```

### 7. Security Level

Navigate to **Security** → **Settings**:
- **Security Level**: Medium (or High for production)
- **Challenge Passage**: 30 minutes
- **Browser Integrity Check**: ON

### 8. Page Rules (Optional but Recommended)

Navigate to **Rules** → **Page Rules**:

**Cache API Responses (GET only):**
```
URL: api.yourdomain.com/api/products*
Settings:
  - Cache Level: Standard
  - Edge Cache TTL: 5 minutes
  - Browser Cache TTL: 2 minutes
```

### 9. Firewall Events & Analytics

Monitor your traffic:
- **Security** → **Events**: View blocked/challenged requests
- **Analytics** → **Traffic**: Monitor bandwidth and requests
- Set up **Notifications** for security events

## Backend Code Changes

### 1. Trust Cloudflare Proxy

Update your Express configuration to trust Cloudflare as a proxy:

**File**: `ibd-backend/src/index.ts` (or main server file)

```typescript
import express from 'express';

const app = express();

// Trust Cloudflare proxy
app.set('trust proxy', true);

// Cloudflare IP ranges - update periodically from:
// https://www.cloudflare.com/ips/
const cloudflareIPs = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];
```

### 2. Get Real Client IP

Create middleware to extract real client IP from Cloudflare headers:

**File**: `ibd-backend/src/middleware/cloudflare.ts`

```typescript
import { Request, Response, NextFunction } from 'express';

/**
 * Middleware to extract real client IP from Cloudflare headers
 */
export const cloudflareRealIP = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  // Cloudflare passes the real client IP in these headers
  const cfConnectingIP = req.headers['cf-connecting-ip'] as string;
  const xForwardedFor = req.headers['x-forwarded-for'] as string;
  
  if (cfConnectingIP) {
    req.ip = cfConnectingIP;
  } else if (xForwardedFor) {
    // X-Forwarded-For can contain multiple IPs, take the first one
    req.ip = xForwardedFor.split(',')[0].trim();
  }
  
  // Store Cloudflare metadata for logging
  (req as any).cloudflare = {
    country: req.headers['cf-ipcountry'],
    ray: req.headers['cf-ray'],
    visitor: req.headers['cf-visitor'],
  };
  
  next();
};

/**
 * Middleware to verify request is coming from Cloudflare
 * Use this on sensitive endpoints for extra security
 */
export const verifyCloudflareOrigin = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const cfConnectingIP = req.headers['cf-connecting-ip'];
  const cfRay = req.headers['cf-ray'];
  
  if (!cfConnectingIP || !cfRay) {
    return res.status(403).json({
      error: 'Forbidden: Direct access not allowed'
    });
  }
  
  next();
};
```

**Usage in main server file:**

```typescript
import { cloudflareRealIP } from './middleware/cloudflare';

// Apply to all routes
app.use(cloudflareRealIP);

// For sensitive admin routes:
import { verifyCloudflareOrigin } from './middleware/cloudflare';
app.use('/api/admin', verifyCloudflareOrigin);
```

### 3. Update CORS Configuration

Update CORS to work with Cloudflare:

**File**: `ibd-backend/src/middleware/cors.ts` (or wherever CORS is configured)

```typescript
import cors from 'cors';

const allowedOrigins = [
  process.env.FRONTEND_URL, // e.g., https://yourdomain.com
  'https://yourdomain.com',
  'https://www.yourdomain.com',
];

export const corsOptions = {
  origin: (origin: string | undefined, callback: Function) => {
    // Allow requests with no origin (like mobile apps or Postman)
    if (!origin) return callback(null, true);
    
    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'CF-Connecting-IP', // Allow Cloudflare headers
    'CF-Ray',
  ],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining'],
  maxAge: 86400, // 24 hours
};

app.use(cors(corsOptions));
```

### 4. Rate Limiting (Application Level)

Add application-level rate limiting as backup:

```bash
npm install express-rate-limit
```

**File**: `ibd-backend/src/middleware/rateLimiter.ts`

```typescript
import rateLimit from 'express-rate-limit';
import { Request, Response } from 'express';

// General API rate limiter
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in headers
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    // Use Cloudflare's real IP
    return req.ip || req.headers['cf-connecting-ip'] as string || 'unknown';
  },
});

// Stricter rate limiter for auth endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: false,
  message: 'Too many authentication attempts, please try again later.',
  keyGenerator: (req: Request) => {
    return req.ip || req.headers['cf-connecting-ip'] as string || 'unknown';
  },
});

// Apply to routes
app.use('/api/', apiLimiter);
app.use('/api/auth/', authLimiter);
```

### 5. Security Headers

Add security headers middleware:

```bash
npm install helmet
```

**File**: `ibd-backend/src/middleware/security.ts`

```typescript
import helmet from 'helmet';

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'https:'],
    },
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
  frameguard: {
    action: 'deny',
  },
  noSniff: true,
  xssFilter: true,
});

app.use(securityHeaders);
```

### 6. Logging Cloudflare Data

Update logging to include Cloudflare metadata:

**File**: `ibd-backend/src/middleware/logger.ts`

```typescript
import morgan from 'morgan';

// Custom token for Cloudflare country
morgan.token('cf-country', (req: any) => req.cloudflare?.country || '-');
morgan.token('cf-ray', (req: any) => req.cloudflare?.ray || '-');

export const logger = morgan(
  ':method :url :status :response-time ms - :cf-country - :cf-ray - :remote-addr'
);

app.use(logger);
```

## Environment Variables

Add to `.env`:

```env
# Cloudflare Configuration
CLOUDFLARE_PROXIED=true
FRONTEND_URL=https://yourdomain.com
API_URL=https://api.yourdomain.com

# Set to true in production
VERIFY_CLOUDFLARE_ORIGIN=true
```

## Testing

### 1. Verify DNS Propagation

```bash
# Check if domain resolves to Cloudflare IPs
dig api.yourdomain.com

# Should return Cloudflare IP ranges (104.x.x.x, etc.)
```

### 2. Test SSL/TLS

```bash
# Check SSL certificate
curl -vI https://api.yourdomain.com

# Should show Cloudflare certificate
```

### 3. Test WAF Rules

```bash
# Test SQL injection detection
curl "https://api.yourdomain.com/api/products?id=1' OR '1'='1"
# Should be blocked by WAF

# Test XSS detection
curl "https://api.yourdomain.com/api/products?search=<script>alert('xss')</script>"
# Should be blocked by WAF
```

### 4. Test Rate Limiting

```bash
# Send multiple requests quickly
for i in {1..150}; do
  curl https://api.yourdomain.com/api/products
done
# Should hit rate limit after 100 requests
```

### 5. Verify Real IP Detection

Check your application logs to ensure real client IPs are logged (not Cloudflare IPs).

## Monitoring & Maintenance

### Daily Tasks
- Review **Security Events** in Cloudflare dashboard
- Check for unusual traffic patterns

### Weekly Tasks
- Review **Analytics** for trends
- Adjust WAF rules based on false positives
- Update rate limits if needed

### Monthly Tasks
- Review and update **Managed Rulesets**
- Check Cloudflare's IP ranges for updates
- Audit custom WAF rules

### Cloudflare IP Ranges
Update the trusted proxy IPs periodically from:
- IPv4: https://www.cloudflare.com/ips-v4
- IPv6: https://www.cloudflare.com/ips-v6

## Security Best Practices

1. **Never expose origin server IP**: Once behind Cloudflare, ensure your origin IP is not publicly discoverable
2. **Use origin certificate**: Install Cloudflare Origin Certificate on your server
3. **Enable authenticated origin pulls**: Ensures requests to origin come from Cloudflare
4. **Monitor security events**: Set up email/webhook notifications for attacks
5. **Regular rule updates**: Keep WAF rules updated based on attack patterns
6. **Implement application-level validation**: Don't rely solely on WAF
7. **Use Cloudflare's Page Shield**: Monitor for client-side threats (Pro plan and above)

## Rollback Plan

If issues occur:

1. **Quick rollback**: Set DNS record to "DNS only" (grey cloud) in Cloudflare
2. **Complete rollback**: Update nameservers back to original provider
3. **Partial rollback**: Disable specific WAF rules causing issues

## Cost Considerations

**Free Plan includes:**
- Unlimited DDoS protection
- Global CDN
- WAF (limited rules)
- SSL/TLS
- Basic analytics

**Pro Plan ($20/month) adds:**
- WAF with advanced rules
- 20 Page Rules
- Image optimization
- Mobile optimization

**Business Plan ($200/month) adds:**
- Advanced DDoS
- Custom SSL certificates
- Prioritized support
- 50 Page Rules

**Recommendation**: Start with Free plan for MVP, upgrade to Pro when traffic increases.

## Troubleshooting

### Issue: 525 SSL Handshake Failed
**Solution**: Check SSL/TLS mode. Use "Full" instead of "Full (strict)" if origin doesn't have valid SSL.

### Issue: 522 Connection Timed Out
**Solution**: Check origin server is accessible and firewall allows Cloudflare IPs.

### Issue: 403 Forbidden
**Solution**: Check WAF rules aren't blocking legitimate traffic. Review Security Events.

### Issue: CORS Errors
**Solution**: Verify CORS headers include Cloudflare headers. Check allowed origins.

### Issue: Wrong Client IP in Logs
**Solution**: Ensure `trust proxy` is enabled and `cloudflareRealIP` middleware is applied.

## References

- [Cloudflare Documentation](https://developers.cloudflare.com/)
- [Cloudflare WAF](https://developers.cloudflare.com/waf/)
- [Cloudflare API](https://developers.cloudflare.com/api/)
- [Cloudflare IP Ranges](https://www.cloudflare.com/ips/)
- [Express Behind Proxies](https://expressjs.com/en/guide/behind-proxies.html)

## Related Specifications

- `008-bot-protection-system.md` - Complements Cloudflare WAF with application-level bot protection
- `002-google-oauth-integration.md` - Authentication flow works with Cloudflare
- `007-email-system-upgrade.md` - Email endpoints protected by WAF

## Status

- **Status**: Pending Implementation
- **Last Updated**: 2026-07-18
- **Next Review**: After production deployment
