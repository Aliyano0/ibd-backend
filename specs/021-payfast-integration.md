# 021 - PayFast Payment Gateway Integration (Backend)

> ⛔ **SUPERSEDED — DO NOT IMPLEMENT.**
> PayFast was never implemented. The payment gateway decision changed to **XPay (by PostEX / XStak)**, which replaces this spec entirely.
> **→ See `041-xpay-payment-gateway.md`** (rev 2.2 — embedded XPay Element checkout, security audit findings H1–H3/M1–M4/X1–X5, A/B/C/D hardening guards, attempt ledger + ledger-as-DLQ, circuit breaker, reconciliation, state-machine/mapper modules).
> Retained for historical context only: the OTP / transaction-token flow, temporary-token exchange and card-form requirements described below were tied to PayFast's API and are **not** part of the XPay integration. XPay is an **embedded (onsite) element** product — XPay Element renders the payment fields inside our own checkout and owns all card entry, 3DS and OTP, so we build **no card-entry UI at all**. The `PAYFAST_ONLINE` enum value reserved by this spec is renamed to `XPAY_ONLINE` in spec 041.

## Overview
Integration of PayFast Pakistan payment gateway for online card payments. This implements a secure, API-based payment processing system supporting debit/credit cards, bank accounts, and wallets.

**Status**: Implementation Pending  
**Priority**: High  
**Estimated Effort**: 3-4 days  
**Dependencies**: None

---

## Table of Contents
1. [Business Requirements](#business-requirements)
2. [Technical Architecture](#technical-architecture)
3. [Database Changes](#database-changes)
4. [API Endpoints](#api-endpoints)
5. [Payment Flow](#payment-flow)
6. [Security Considerations](#security-considerations)
7. [Error Handling](#error-handling)
8. [Testing Strategy](#testing-strategy)
9. [Environment Configuration](#environment-configuration)
10. [Implementation Phases](#implementation-phases)

---

## Business Requirements

### Functional Requirements
- **FR-1**: Support online card payments (Visa, Master, UPI, Paypak)
- **FR-2**: Support bank account payments (direct debit)
- **FR-3**: Support wallet payments (JazzCash, EasyPaisa, etc.)
- **FR-4**: OTP verification for transactions
- **FR-5**: Real-time payment status tracking
- **FR-6**: Transaction status webhooks
- **FR-7**: Payment refund capability
- **FR-8**: 3D Secure authentication for card payments

### Non-Functional Requirements
- **NFR-1**: Payment processing within 30 seconds
- **NFR-2**: 99.9% payment API availability
- **NFR-3**: PCI-DSS compliant (card data never stored)
- **NFR-4**: Transaction logs retained for 7 years
- **NFR-5**: Secure credential storage (encrypted)

### Out of Scope (MVP)
- Recurring payments / subscriptions
- Saved card tokenization
- Installment plans
- Multiple currency support (PKR only)

---

## Technical Architecture

### Payment Flow Type
**Scenario 1: Temporary Token Flow** (From PayFast Docs)
1. Get authentication token
2. Create temporary transaction token with card/account details
3. Initiate tokenized transaction with OTP
4. Poll for transaction status
5. Update order payment status

### Components

```
┌─────────────────────────────────────────────────────────────┐
│                         Frontend                             │
│              (User enters payment details)                   │
└────────────────────┬────────────────────────────────────────┘
                     │
                     ▼
┌─────────────────────────────────────────────────────────────┐
│                    Backend API Layer                         │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  PayFast Controller                                    │  │
│  │  - POST /api/v1/payfast/initiate                      │  │
│  │  - POST /api/v1/payfast/validate                      │  │
│  │  - POST /api/v1/payfast/complete                      │  │
│  │  - GET  /api/v1/payfast/status/:transactionId        │  │
│  │  - POST /api/v1/payfast/webhook                       │  │
│  └────────────────────┬──────────────────────────────────┘  │
│                       ▼                                      │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  PayFast Service                                       │  │
│  │  - Token management                                    │  │
│  │  - Transaction lifecycle                               │  │
│  │  - Status polling                                      │  │
│  │  - Webhook verification                                │  │
│  └────────────────────┬──────────────────────────────────┘  │
│                       ▼                                      │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  PayFast API Client                                    │  │
│  │  - HTTP client wrapper                                 │  │
│  │  - Request/response formatting                         │  │
│  │  - Error mapping                                       │  │
│  └────────────────────┬──────────────────────────────────┘  │
└───────────────────────┼──────────────────────────────────────┘
                        ▼
┌─────────────────────────────────────────────────────────────┐
│                  PayFast API Gateway                         │
│           (https://api.gopayfast.com)                        │
└─────────────────────────────────────────────────────────────┘
```

---

## Database Changes

### 1. Update `Payment` Model

```prisma
model Payment {
  id                String        @id @default(cuid())
  orderId           String        @unique
  paymentMethod     PaymentMethod
  paymentStatus     PaymentStatus @default(PENDING)
  amount            Decimal       @db.Decimal(10, 2)
  transactionId     String?       // PayFast transaction_id
  payfastToken      String?       // Temporary instrument token
  payfastBasketId   String?       // Our order number sent to PayFast
  bankTransferProof String?
  paidAt            DateTime?
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt
  
  // New PayFast specific fields
  payfastResponse   Json?         // Store complete PayFast response
  payfastStatus     String?       // PayFast status_code
  payfastMessage    String?       // PayFast status_msg
  lastStatusCheck   DateTime?     // Last time status was polled
  
  order             Order         @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@index([orderId])
  @@index([transactionId])
  @@index([payfastBasketId])
  @@map("payments")
}
```

### 2. New `PayFastTransaction` Model (for logging)

```prisma
model PayFastTransaction {
  id                String   @id @default(cuid())
  orderId           String
  basketId          String   // Order number
  transactionId     String?  // PayFast transaction ID
  instrumentToken   String?  // Temporary token
  amount            Decimal  @db.Decimal(10, 2)
  paymentType       String   // 'card', 'account', 'wallet'
  bankCode          String?
  statusCode        String?
  statusMessage     String?
  requestPayload    Json?    // Sanitized request (no sensitive data)
  responsePayload   Json?    // Complete response
  customerIp        String
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt

  @@index([orderId])
  @@index([basketId])
  @@index([transactionId])
  @@map("payfast_transactions")
}
```

### 3. Migration Script

```bash
npx prisma migrate dev --name add_payfast_support
```

---

## API Endpoints

### 1. Initiate Payment

**Endpoint**: `POST /api/v1/payfast/initiate`  
**Auth**: Required (JWT) OR Guest (with order validation)  
**Description**: Get temporary transaction token from PayFast

**Request Body**:
```json
{
  "orderId": "clxxx",
  "paymentDetails": {
    "type": "card",  // 'card' | 'account' | 'wallet'
    "bankCode": "XXXXXX",
    
    // For card payments
    "cardNumber": "4111111111111111",
    "expiryMonth": "12",
    "expiryYear": "2025",
    "cvv": "123",
    
    // For account payments
    "accountNumber": "1234567890",
    "cnicNumber": "42101-1234567-1",
    "accountTitle": "John Doe",
    
    // For wallet payments
    "mobileNumber": "03001234567"
  }
}
```

**Response**:
```json
{
  "success": true,
  "data": {
    "instrumentToken": "xxx",
    "transactionId": "xxx",
    "otpRequired": true,
    "message": "OTP sent to registered mobile number"
  }
}
```

**Business Logic**:
1. Validate order exists and belongs to user
2. Validate order amount matches
3. Validate order payment status is PENDING
4. Get PayFast auth token
5. Create temporary transaction token via PayFast API
6. Store transaction details in database
7. Return token and transaction ID

---

### 2. Validate OTP and Complete Payment

**Endpoint**: `POST /api/v1/payfast/complete`  
**Auth**: Required (JWT) OR Guest (with order validation)  
**Description**: Complete payment with OTP

**Request Body**:
```json
{
  "orderId": "clxxx",
  "instrumentToken": "xxx",
  "transactionId": "xxx",
  "otp": "123456"
}
```

**Response**:
```json
{
  "success": true,
  "data": {
    "orderId": "clxxx",
    "paymentStatus": "PAID",
    "transactionId": "xxx",
    "statusCode": "00",
    "statusMessage": "Processed OK"
  }
}
```

**Business Logic**:
1. Validate order and transaction match
2. Call PayFast tokenized transaction API with OTP
3. Handle response status codes
4. Update order and payment records
5. Send confirmation email
6. Return status to frontend

---

### 3. Check Payment Status

**Endpoint**: `GET /api/v1/payfast/status/:transactionId`  
**Auth**: Required (JWT) OR Guest (with order validation)  
**Description**: Poll payment status

**Response**:
```json
{
  "success": true,
  "data": {
    "transactionId": "xxx",
    "statusCode": "00",
    "statusMessage": "Processed OK",
    "basketId": "ORDER-123",
    "isPending": false,
    "isSuccess": true,
    "isFailed": false
  }
}
```

---

### 4. Payment Webhook

**Endpoint**: `POST /api/v1/payfast/webhook`  
**Auth**: Webhook signature verification  
**Description**: Receive payment status updates from PayFast

**Request Body**: (PayFast format)
```json
{
  "transaction_id": "xxx",
  "basket_id": "ORDER-123",
  "status_code": "00",
  "status_msg": "Processed OK",
  "txnamt": "1000.00"
}
```

**Response**:
```json
{
  "success": true
}
```

**Business Logic**:
1. Verify webhook signature
2. Validate transaction exists
3. Update payment status if changed
4. Update order status if paid
5. Log webhook event
6. Send email if status changed to paid

---

### 5. Get Supported Banks

**Endpoint**: `GET /api/v1/payfast/banks`  
**Auth**: None  
**Description**: Get list of supported banks/issuers

**Response**:
```json
{
  "success": true,
  "data": {
    "banks": [
      {
        "bankCode": "XXXXXX",
        "name": "Bank Name",
        "recurringAllowed": false,
        "otpRequired": true
      }
    ]
  }
}
```

---

## Payment Flow

### Complete Payment Flow Diagram

```
┌──────────┐                                                     
│  User    │                                                     
└────┬─────┘                                                     
     │                                                           
     │ 1. Place Order                                           
     ▼                                                           
┌──────────────┐                                                
│   Frontend   │                                                
└──────┬───────┘                                                
       │                                                         
       │ 2. POST /orders (create order)                         
       ▼                                                         
┌──────────────────┐                                            
│  Order Service   │                                            
│  (Creates order  │                                            
│   with PENDING)  │                                            
└──────┬───────────┘                                            
       │                                                         
       │ 3. Order created (status: PENDING)                     
       ▼                                                         
┌──────────────┐                                                
│   Frontend   │                                                
│ (Shows       │                                                
│  payment UI) │                                                
└──────┬───────┘                                                
       │                                                         
       │ 4. User enters card details                            
       │ 5. POST /payfast/initiate                              
       ▼                                                         
┌───────────────────┐                                           
│ PayFast Service   │                                           
└─────────┬─────────┘                                           
          │                                                      
          │ 6. POST /token (get auth token)                     
          ▼                                                      
     ┌────────────┐                                             
     │  PayFast   │                                             
     │    API     │                                             
     └─────┬──────┘                                             
           │                                                     
           │ 7. Returns auth token                              
           ▼                                                     
┌───────────────────┐                                           
│ PayFast Service   │                                           
└─────────┬─────────┘                                           
          │                                                      
          │ 8. POST /transaction/token                          
          │    (create temp token with card details)            
          ▼                                                      
     ┌────────────┐                                             
     │  PayFast   │                                             
     │    API     │                                             
     └─────┬──────┘                                             
           │                                                     
           │ 9. Returns instrument_token + transaction_id       
           │    (OTP sent to customer's phone)                  
           ▼                                                     
┌──────────────┐                                                
│   Frontend   │                                                
│ (Shows OTP   │                                                
│  input)      │                                                
└──────┬───────┘                                                
       │                                                         
       │ 10. User enters OTP                                    
       │ 11. POST /payfast/complete                             
       ▼                                                         
┌───────────────────┐                                           
│ PayFast Service   │                                           
└─────────┬─────────┘                                           
          │                                                      
          │ 12. POST /transaction/tokenized                     
          │     (complete payment with OTP)                     
          ▼                                                      
     ┌────────────┐                                             
     │  PayFast   │                                             
     │    API     │                                             
     └─────┬──────┘                                             
           │                                                     
           │ 13. Returns status (00 = success)                  
           ▼                                                     
┌───────────────────┐                                           
│ PayFast Service   │                                           
│ - Update Payment  │                                           
│ - Update Order    │                                           
│ - Send Email      │                                           
└─────────┬─────────┘                                           
          │                                                      
          │ 14. Return success to frontend                      
          ▼                                                     
┌──────────────┐                                                
│   Frontend   │                                                
│ (Redirect to │                                                
│  success)    │                                                
└──────────────┘                                                
```

---

## Security Considerations

### 1. PCI-DSS Compliance
- **Never store card numbers, CVV, or expiry dates**
- Card details sent directly from frontend to PayFast
- Backend only handles tokens and transaction IDs
- All card data transmitted over HTTPS only

### 2. API Security
- **Authentication token caching**: Cache for 50 minutes (expires in 1 hour)
- **Webhook signature verification**: Validate all webhook requests
- **Rate limiting**: 10 requests/minute per IP for payment initiation
- **IP whitelisting**: PayFast webhook IPs only

### 3. Data Protection
- **Encrypt sensitive fields**: PayFast credentials encrypted at rest
- **Sanitize logs**: Remove card numbers from all logs
- **Transaction audit trail**: Log all payment attempts
- **GDPR compliance**: Allow users to request transaction data deletion

### 4. Error Handling
- **Never expose PayFast credentials** in error messages
- **Generic error messages** to users
- **Detailed errors logged** server-side only
- **Failed transaction tracking**: Flag suspicious patterns

---

## Error Handling

### PayFast Error Codes Mapping

| PayFast Code | Description | Action |
|-------------|-------------|--------|
| 00 | Processed OK | Mark as PAID |
| 001 | Pending | Keep polling |
| 002 | Time Out | Show timeout error, allow retry |
| 97 | Insufficient Balance | Show user-friendly error |
| 106 | Limit Exceeded | Show user-friendly error |
| 14 | Incorrect Details | Show validation error |
| 55 | Invalid OTP/PIN | Allow OTP retry (max 3) |
| 54 | Card Expired | Show card error |
| 75 | Max PIN Retries | Lock transaction |
| 423 | System Error | Show generic error, log details |

### Error Response Format

```json
{
  "success": false,
  "error": {
    "code": "PAYMENT_FAILED",
    "message": "Payment could not be processed. Please try again.",
    "details": {
      "payfastCode": "97",
      "payfastMessage": "Insufficient balance"
    },
    "retryable": true
  }
}
```

---

## Testing Strategy

### 1. Unit Tests
- PayFast API client methods
- Token generation and validation
- Webhook signature verification
- Error code mapping
- Payment status transitions

### 2. Integration Tests
- Complete payment flow (sandbox)
- OTP verification flow
- Status polling
- Webhook handling
- Failed payment scenarios
- Timeout handling

### 3. Test Cards (Sandbox)
```
Success: 4111111111111111
Insufficient Funds: 4000000000000002
Invalid Card: 4000000000000127
```

### 4. Test Scenarios
- ✓ Successful card payment
- ✓ Failed payment (insufficient funds)
- ✓ Invalid OTP (3 retries)
- ✓ Payment timeout
- ✓ Duplicate transaction prevention
- ✓ Concurrent payment attempts
- ✓ Webhook delivery failure
- ✓ Network timeout during payment

---

## Environment Configuration

### Environment Variables

```bash
# PayFast Configuration
PAYFAST_BASE_URL=https://api.gopayfast.com  # or sandbox URL
PAYFAST_MERCHANT_ID=your_merchant_id
PAYFAST_SECRET_KEY=your_secret_key
PAYFAST_HASH_KEY=your_hash_key  # For HMAC-SHA256
PAYFAST_WEBHOOK_SECRET=your_webhook_secret

# PayFast Settings
PAYFAST_TIMEOUT=30000  # 30 seconds
PAYFAST_TOKEN_CACHE_TTL=3000  # 50 minutes (token expires in 60)
PAYFAST_STATUS_POLL_INTERVAL=5000  # 5 seconds
PAYFAST_MAX_POLL_ATTEMPTS=12  # Max 1 minute polling
```

### Example `.env.example` Addition

```bash
# PayFast Payment Gateway
PAYFAST_BASE_URL=https://sandbox.gopayfast.com
PAYFAST_MERCHANT_ID=
PAYFAST_SECRET_KEY=
PAYFAST_HASH_KEY=
PAYFAST_WEBHOOK_SECRET=
```

---

## Implementation Phases

### Phase 1: Core Infrastructure (Day 1)
- [ ] Database schema updates
- [ ] PayFast API client setup
- [ ] Token management service
- [ ] Basic error handling

### Phase 2: Payment Flow (Day 2)
- [ ] Initiate payment endpoint
- [ ] Complete payment endpoint
- [ ] Status checking endpoint
- [ ] Transaction logging

### Phase 3: Integration & Testing (Day 3)
- [ ] Webhook endpoint
- [ ] Email notifications
- [ ] Unit tests
- [ ] Integration tests
- [ ] Sandbox testing

### Phase 4: Security & Production (Day 4)
- [ ] Security audit
- [ ] Rate limiting
- [ ] Error monitoring setup
- [ ] Documentation
- [ ] Production deployment

---

## API Documentation Template

### PayFast Service Methods

```typescript
// src/services/payfast.service.ts

/**
 * Get PayFast authentication token (cached)
 */
export async function getAuthToken(): Promise<string>

/**
 * Get list of supported banks
 */
export async function getBanks(): Promise<Bank[]>

/**
 * Create temporary transaction token
 */
export async function createTransactionToken(
  orderId: string,
  paymentDetails: PaymentDetails
): Promise<TransactionTokenResponse>

/**
 * Complete payment with OTP
 */
export async function completePayment(
  orderId: string,
  instrumentToken: string,
  transactionId: string,
  otp: string
): Promise<PaymentResponse>

/**
 * Check transaction status
 */
export async function getTransactionStatus(
  transactionId: string
): Promise<TransactionStatus>

/**
 * Process webhook notification
 */
export async function handleWebhook(
  payload: WebhookPayload,
  signature: string
): Promise<void>
```

---

## Monitoring & Alerts

### Metrics to Track
- Payment success rate
- Average payment time
- Failed transaction reasons
- OTP retry rate
- Webhook delivery success
- Token cache hit rate

### Alerts
- Payment success rate < 90%
- Webhook failures > 5 in 10 minutes
- PayFast API downtime
- High transaction failure rate

---

## Rollback Plan

### If Issues Arise
1. Disable PayFast payment option in frontend
2. Mark all pending PayFast payments as failed
3. Notify customers via email
4. Revert to COD/Bank Transfer only
5. Investigate and fix issues
6. Re-enable after thorough testing

---

## References

- PayFast Official Documentation: https://gopayfast.com/docs/
- PCI-DSS Guidelines: https://www.pcisecuritystandards.org/
- HMAC-SHA256 Implementation: Node.js crypto module

---

## Change Log

| Date | Version | Changes | Author |
|------|---------|---------|--------|
| 2026-09-04 | 1.0 | Initial specification | System |

---

## Approval

- [ ] Product Owner
- [ ] Tech Lead
- [ ] Security Team
- [ ] QA Lead
