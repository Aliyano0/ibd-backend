# Spec 030: Checkout Code Quality & Type Safety Improvements

## Overview
Address type safety issues, validation logic duplication, address data modeling, and remaining polish enhancements for the checkout flow.

## Problems Identified

### 1. Type Safety Issues with `as any`
**Location:** Multiple locations

**Current State:**
```typescript
// CheckoutClient.tsx
error={(shippingErrors as any).fullName}
onChange={(e) => setShipping({ ...shipping, fullName: e.target.value })}

// order.controller.ts
const result = await orderService.getUserOrders(userId, req.query as any);
```

**Issues:**
- Bypasses TypeScript safety
- Runtime errors not caught at compile time
- Hard to refactor
- Poor IDE support

### 2. Validation Logic Duplicated
**Location:** `CheckoutClient.tsx:139-186`, `order.validator.ts:6-27`

**Current State:**
- Frontend has custom validation functions
- Backend has Zod schemas
- Logic duplicated and can drift
- Double maintenance burden

**Issues:**
- Validation rules can become inconsistent
- Changes must be made in two places
- Higher risk of bugs

### 3. Address Stored as JSON String
**Location:** `order.service.ts:215-216`, `prisma/schema.prisma`

**Current State:**
```typescript
shippingAddress: JSON.stringify(data.shippingAddress),
billingAddress: JSON.stringify(billingAddress),
```

**Issues:**
- Cannot query by address fields
- Cannot generate reports by city/region
- Difficult to validate
- Poor data integrity
- Cannot index for performance

### 4. No Address Autocomplete
**Location:** `CheckoutClient.tsx:372-400`

**Current State:**
- Manual address entry
- Prone to typos and errors
- Poor UX

**Issues:**
- Higher cart abandonment
- Delivery errors from bad addresses
- Time-consuming to fill out

### 5. Phone Number Not Normalized
**Location:** `CheckoutClient.tsx:159`

**Current State:**
- Validation accepts multiple formats
- Stored as-is without normalization
- Inconsistent data in database

**Issues:**
- Difficult to search/filter by phone
- Cannot dedupe customers
- SMS integration issues

## Proposed Solutions

### Solution 1: Fix Type Safety

#### Define Proper Types
```typescript
// types/checkout.ts
export interface ShippingForm {
  fullName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  province: string;
  postalCode: string;
  saveAddress: boolean;
}

export type ShippingFormErrors = Partial<Record<keyof ShippingForm, string>>;

export interface PaymentForm {
  method: 'cod' | 'bank_transfer';
}

export interface CheckoutFormData {
  shipping: ShippingForm;
  payment: PaymentForm;
  shippingMethodId: string;
  promo: {
    code: string | null;
    applied: boolean;
  };
  guest: {
    createAccount: boolean;
    password: string;
    honeypot: string;
  };
}

export interface OrderQueryParams {
  page?: number;
  limit?: number;
  status?: OrderStatus;
  userId?: string;
  startDate?: Date;
  endDate?: Date;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}
```

#### Fix Controller Types
```typescript
// order.controller.ts
export const getUserOrders = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user!.id;
    
    // Parse and validate query params
    const query: OrderQueryParams = {
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      status: req.query.status as OrderStatus | undefined,
      sortBy: req.query.sortBy as string | undefined,
      sortOrder: req.query.sortOrder as 'asc' | 'desc' | undefined,
    };
    
    const result = await orderService.getUserOrders(userId, query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};
```

#### Type-Safe Component Props
```typescript
// components/ShippingStep.tsx
interface ShippingStepProps {
  data: ShippingForm;
  errors: ShippingFormErrors;
  isAuthenticated: boolean;
  onChange: <K extends keyof ShippingForm>(field: K, value: ShippingForm[K]) => void;
  onNext: () => void;
}

export function ShippingStep({ 
  data, 
  errors, 
  isAuthenticated, 
  onChange, 
  onNext 
}: ShippingStepProps) {
  return (
    <div>
      <Field label="Full Name" error={errors.fullName}>
        <input
          value={data.fullName}
          onChange={(e) => onChange('fullName', e.target.value)}
          className={inputCls(errors.fullName)}
        />
      </Field>
      {/* ... */}
    </div>
  );
}
```

### Solution 2: Share Validation Logic

#### Option A: Share Zod Schemas
```typescript
// shared/validators/checkout.ts (shared between FE & BE)
import { z } from 'zod';

export const shippingAddressSchema = z.object({
  fullName: z.string().min(3, 'Name must be at least 3 characters'),
  email: z.string().email('Invalid email address'),
  phone: z.string().regex(/^(\+92|0)?[0-9]{10,11}$/, 'Invalid phone number'),
  address: z.string().min(10, 'Please provide a complete address'),
  city: z.string().min(2, 'Invalid city name'),
  province: z.string(),
  postalCode: z.string().regex(/^[0-9]{5}$/, 'Invalid postal code'),
});

export const paymentMethodSchema = z.enum(['COD', 'BANK_TRANSFER']);

export const createOrderSchema = z.object({
  shippingAddress: shippingAddressSchema,
  billingAddress: shippingAddressSchema.optional(),
  paymentMethod: paymentMethodSchema,
  shippingMethodId: z.string().min(1),
  promoCode: z.string().optional(),
  sameAsShipping: z.boolean().optional(),
  
  // Guest fields
  guestEmail: z.string().email().optional(),
  guestPhone: z.string().optional(),
  guestFullName: z.string().optional(),
  items: z.array(z.object({
    productId: z.string(),
    variantId: z.string().optional(),
    quantity: z.number().int().positive(),
  })).optional(),
  
  // Account creation
  createAccount: z.boolean().optional(),
  password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Must contain uppercase letter')
    .regex(/[0-9]/, 'Must contain number')
    .optional(),
    
  expectedTotal: z.number().positive().optional(),
  _honeypot: z.string().optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
```

#### Frontend Usage with React Hook Form
```typescript
// hooks/useCheckoutForm.ts
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createOrderSchema } from '@/shared/validators/checkout';

export function useCheckoutForm() {
  const {
    register,
    handleSubmit,
    formState: { errors, isValidating },
    watch,
    setValue,
  } = useForm({
    resolver: zodResolver(createOrderSchema),
    mode: 'onBlur',
  });
  
  return {
    register,
    handleSubmit,
    errors,
    isValidating,
    watch,
    setValue,
  };
}
```

#### Backend Usage (Already Implemented)
```typescript
// validators/order.validator.ts
export { createOrderSchema } from '@/shared/validators/checkout';
```

### Solution 3: Normalize Address Data Model

#### Database Schema
```prisma
model Address {
  id           String   @id @default(cuid())
  userId       String?
  user         User?    @relation(fields: [userId], references: [id], onDelete: Cascade)
  
  // Address fields
  fullName     String
  phoneNumber  String
  addressLine1 String
  addressLine2 String?
  city         String
  state        String
  postalCode   String
  country      String   @default("Pakistan")
  
  // Metadata
  type         AddressType? // SHIPPING, BILLING, BOTH
  isDefault    Boolean      @default(false)
  label        String?      // "Home", "Office", etc.
  
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
  
  // Relations
  shippingOrders Order[] @relation("shipping_address")
  billingOrders  Order[] @relation("billing_address")
  
  @@index([userId])
  @@index([city, state])
  @@map("addresses")
}

enum AddressType {
  SHIPPING
  BILLING
  BOTH
}

model Order {
  id                  String    @id @default(cuid())
  // ... other fields
  
  shippingAddressId   String
  shippingAddress     Address   @relation("shipping_address", fields: [shippingAddressId], references: [id])
  
  billingAddressId    String
  billingAddress      Address   @relation("billing_address", fields: [billingAddressId], references: [id])
  
  @@index([shippingAddressId])
  @@index([billingAddressId])
  @@map("orders")
}
```

#### Migration Strategy
```typescript
// services/address.service.ts
export const createOrUpdateAddress = async (
  addressData: AddressInput,
  userId?: string
): Promise<Address> => {
  // Check if similar address exists (deduplication)
  if (userId) {
    const existing = await prisma.address.findFirst({
      where: {
        userId,
        addressLine1: addressData.addressLine1,
        city: addressData.city,
        postalCode: addressData.postalCode,
      },
    });
    
    if (existing) {
      return existing;
    }
  }
  
  return await prisma.address.create({
    data: {
      ...addressData,
      userId,
    },
  });
};

// Updated order creation
export const createOrder = async (data: CreateOrderData, userId?: string) => {
  // ... validation logic
  
  const order = await prisma.$transaction(async (tx) => {
    // Create or reuse shipping address
    const shippingAddress = await createOrUpdateAddress(
      data.shippingAddress,
      userId
    );
    
    // Create or reuse billing address
    const billingAddress = data.sameAsShipping
      ? shippingAddress
      : await createOrUpdateAddress(data.billingAddress!, userId);
    
    // Create order with address references
    const newOrder = await tx.order.create({
      data: {
        // ... other fields
        shippingAddressId: shippingAddress.id,
        billingAddressId: billingAddress.id,
      },
      include: {
        shippingAddress: true,
        billingAddress: true,
      },
    });
    
    // ... rest of logic
    
    return newOrder;
  });
  
  return order;
};
```

#### Backward Compatibility
```typescript
// For existing orders with JSON addresses, create a migration
// prisma/migrations/XXX_normalize_addresses.ts

async function migrateAddresses() {
  const orders = await prisma.order.findMany({
    where: {
      shippingAddressId: null, // Old orders without normalized addresses
    },
  });
  
  for (const order of orders) {
    // Parse JSON addresses
    const shippingAddr = JSON.parse(order.shippingAddress as string);
    const billingAddr = JSON.parse(order.billingAddress as string);
    
    // Create address records
    const shippingAddress = await prisma.address.create({
      data: {
        userId: order.userId,
        fullName: shippingAddr.fullName,
        phoneNumber: shippingAddr.phoneNumber,
        addressLine1: shippingAddr.addressLine1,
        addressLine2: shippingAddr.addressLine2,
        city: shippingAddr.city,
        state: shippingAddr.state,
        postalCode: shippingAddr.postalCode,
        country: shippingAddr.country || 'Pakistan',
        type: 'SHIPPING',
      },
    });
    
    const billingAddress = await prisma.address.create({
      data: {
        userId: order.userId,
        fullName: billingAddr.fullName,
        phoneNumber: billingAddr.phoneNumber,
        addressLine1: billingAddr.addressLine1,
        addressLine2: billingAddr.addressLine2,
        city: billingAddr.city,
        state: billingAddr.state,
        postalCode: billingAddr.postalCode,
        country: billingAddr.country || 'Pakistan',
        type: 'BILLING',
      },
    });
    
    // Update order to reference addresses
    await prisma.order.update({
      where: { id: order.id },
      data: {
        shippingAddressId: shippingAddress.id,
        billingAddressId: billingAddress.id,
      },
    });
  }
}
```

### Solution 4: Phone Number Normalization

```typescript
// utils/phone.ts
export const normalizePhone = (phone: string): string => {
  // Remove all non-digit characters
  let digits = phone.replace(/\D/g, '');
  
  // Handle Pakistani numbers
  if (digits.startsWith('92')) {
    // Already has country code
    return `+${digits}`;
  } else if (digits.startsWith('0')) {
    // Remove leading 0, add country code
    return `+92${digits.substring(1)}`;
  } else if (digits.length === 10) {
    // Assume Pakistani number without country code or leading 0
    return `+92${digits}`;
  }
  
  return `+${digits}`;
};

export const formatPhoneDisplay = (phone: string): string => {
  const normalized = normalizePhone(phone);
  
  // Format as +92 3XX XXX XXXX
  if (normalized.startsWith('+92')) {
    const digits = normalized.substring(3);
    if (digits.length === 10) {
      return `+92 ${digits.substring(0, 3)} ${digits.substring(3, 6)} ${digits.substring(6)}`;
    }
  }
  
  return normalized;
};

// Usage in validation
export const phoneSchema = z.string()
  .transform(normalizePhone)
  .refine(
    (val) => /^\+92[0-9]{10}$/.test(val),
    'Invalid Pakistani phone number'
  );
```

### Solution 5: Address Autocomplete (Future Enhancement)

```typescript
// hooks/useAddressAutocomplete.ts
import { useState, useCallback } from 'react';
import { debounce } from '@/utils/debounce';

interface AddressSuggestion {
  description: string;
  placeId: string;
}

export function useAddressAutocomplete() {
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  
  const search = useCallback(
    debounce(async (query: string) => {
      if (!query || query.length < 3) {
        setSuggestions([]);
        return;
      }
      
      setIsLoading(true);
      
      try {
        // Option 1: Google Places API
        const response = await fetch(
          `/api/places/autocomplete?input=${encodeURIComponent(query)}&country=pk`
        );
        const data = await response.json();
        setSuggestions(data.predictions || []);
        
        // Option 2: Custom Pakistani address database
        // const response = await fetch(`/api/addresses/search?q=${query}`);
      } catch (error) {
        console.error('Address search failed:', error);
      } finally {
        setIsLoading(false);
      }
    }, 300),
    []
  );
  
  const selectAddress = async (placeId: string) => {
    try {
      const response = await fetch(`/api/places/details?placeId=${placeId}`);
      const data = await response.json();
      
      // Parse Google Places result into address form
      return {
        address: data.formatted_address,
        city: data.city,
        state: data.state,
        postalCode: data.postal_code,
      };
    } catch (error) {
      console.error('Failed to fetch address details:', error);
      return null;
    }
  };
  
  return {
    suggestions,
    isLoading,
    search,
    selectAddress,
  };
}
```

## Additional Enhancements

### Analytics Integration
```typescript
// utils/analytics.ts
export const trackCheckoutEvent = (
  event: string,
  properties?: Record<string, any>
) => {
  if (typeof window === 'undefined') return;
  
  // Google Analytics 4
  if (window.gtag) {
    window.gtag('event', event, properties);
  }
  
  // Facebook Pixel
  if (window.fbq) {
    window.fbq('track', event, properties);
  }
  
  // Custom analytics endpoint
  fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, properties, timestamp: Date.now() }),
  }).catch(console.error);
};

// Usage
trackCheckoutEvent('checkout_started', { 
  value: subtotal,
  currency: 'PKR',
  items: items.length 
});

trackCheckoutEvent('checkout_step_completed', { 
  step: 'shipping',
  value: subtotal 
});

trackCheckoutEvent('order_placed', { 
  orderId: order.orderNumber,
  value: order.total,
  currency: 'PKR',
  items: order.items.length,
  paymentMethod: order.paymentMethod,
  shippingMethod: order.shippingMethod.code,
});
```

### Error Boundary
```typescript
// components/CheckoutErrorBoundary.tsx
import { Component, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class CheckoutErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  
  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }
  
  componentDidCatch(error: Error, errorInfo: any) {
    console.error('Checkout error:', error, errorInfo);
    
    // Log to error tracking service
    if (typeof window !== 'undefined' && window.Sentry) {
      window.Sentry.captureException(error);
    }
  }
  
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-ibd-cream flex items-center justify-center px-6">
          <div className="bg-white rounded-2xl border border-gray-100 shadow-xl max-w-md w-full p-10 text-center">
            <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-6">
              <svg className="w-8 h-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            
            <h2 className="font-jacquesShadow text-ibd-dark text-xl uppercase tracking-widest mb-2">
              Something Went Wrong
            </h2>
            <p className="font-jaldi text-gray-500 text-sm mb-6">
              We encountered an error while processing your checkout. Please try again.
            </p>
            
            <div className="space-y-3">
              <button
                onClick={() => window.location.reload()}
                className="btn-primary w-full"
              >
                Reload Page
              </button>
              <a href="/cart" className="font-jaldi text-sm text-ibd-navy hover:underline block">
                Return to Cart
              </a>
            </div>
          </div>
        </div>
      );
    }
    
    return this.props.children;
  }
}
```

## Implementation Plan

### Phase 1: Type Safety (Week 1)
1. Define all TypeScript interfaces
2. Remove all `as any` casts
3. Fix controller type issues
4. Enable strict mode

### Phase 2: Shared Validation (Week 1-2)
1. Create shared validators package
2. Install React Hook Form + Zod resolver
3. Update frontend to use shared schemas
4. Update backend to use shared schemas

### Phase 3: Address Normalization (Week 2-3)
1. Create Address model
2. Write migration script
3. Update order creation service
4. Migrate existing orders
5. Add address management UI

### Phase 4: Phone Normalization (Week 2)
1. Implement normalization utilities
2. Update validators
3. Migrate existing phone numbers
4. Update display formatting

### Phase 5: Enhancements (Week 3-4)
1. Add analytics tracking
2. Implement error boundary
3. Add address autocomplete (optional)
4. Performance optimization

## Testing Requirements

### Unit Tests
1. Phone normalization
2. Address deduplication
3. Type guards and validators
4. Analytics tracking

### Integration Tests
1. Order creation with normalized data
2. Address reuse logic
3. Validation consistency (FE & BE)

### Migration Tests
1. Address migration script
2. Phone number migration
3. Backward compatibility

## Success Metrics

1. **Type Safety**
   - Zero `as any` casts
   - TypeScript strict mode enabled
   - 100% typed API responses

2. **Data Quality**
   - 100% normalized phone numbers
   - Address reuse rate > 30%
   - Query performance improvement > 50%

3. **Code Maintainability**
   - Single source of truth for validation
   - Shared code between FE & BE
   - Reduced duplication

## Documentation

- Type definitions guide
- Shared validation usage
- Address normalization strategy
- Phone number formatting standards
- Analytics events catalog
