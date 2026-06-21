# User Profile Management System

**Feature ID**: 011
**Created**: 2024-06-16
**Status**: Completed
**Version**: 1.0.0

## Overview

The User Profile Management System provides authenticated users with the ability to manage their personal information, change passwords, and maintain multiple delivery/billing addresses. This system is essential for the e-commerce platform's user experience.

## Features Implemented

### 1. User Profile Management
- View current user profile
- Update profile information (name, phone number)
- Change password with current password verification

### 2. Address Management
- Create multiple addresses
- View all addresses
- View single address by ID
- Update existing addresses
- Delete addresses
- Support for default address selection

## Database Schema

The system uses existing User and Address models from the Prisma schema:

```prisma
model User {
  id            String    @id @default(cuid())
  email         String    @unique
  password      String
  fullName      String
  phoneNumber   String?
  role          UserRole  @default(USER)
  emailVerified Boolean   @default(false)
  isActive      Boolean   @default(true)
  addresses     Address[]
  orders        Order[]
  reviews       Review[]
  cart          Cart?
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
}

model Address {
  id           String   @id @default(cuid())
  userId       String
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  fullName     String
  phoneNumber  String
  addressLine1 String
  addressLine2 String?
  city         String
  state        String
  postalCode   String
  country      String   @default("Pakistan")
  isDefault    Boolean  @default(false)
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}
```

## API Endpoints

### 1. Get User Profile

**Endpoint**: `GET /api/users/profile`
**Authentication**: Required (JWT)
**Authorization**: User, Admin

**Description**: Retrieves the authenticated user's profile information including statistics.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "clxxx123456",
    "email": "user@example.com",
    "fullName": "John Doe",
    "phoneNumber": "+923001234567",
    "role": "USER",
    "emailVerified": true,
    "isActive": true,
    "createdAt": "2024-01-15T10:30:00.000Z",
    "updatedAt": "2024-06-16T08:45:00.000Z",
    "_count": {
      "orders": 5,
      "reviews": 3
    }
  }
}
```

**Error Responses**:
- `401 Unauthorized`: Missing or invalid token
- `404 Not Found`: User not found

---

### 2. Update User Profile

**Endpoint**: `PUT /api/users/profile`
**Authentication**: Required (JWT)
**Authorization**: User, Admin

**Description**: Updates the authenticated user's profile information.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
Content-Type: application/json
```

**Request Body**:
```json
{
  "fullName": "John Smith",
  "phoneNumber": "+923009876543"
}
```

**Validation Rules**:
- `fullName` (optional): Minimum 2 characters
- `phoneNumber` (optional): Must match international phone number format `^\+?[1-9]\d{1,14}$`

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "clxxx123456",
    "email": "user@example.com",
    "fullName": "John Smith",
    "phoneNumber": "+923009876543",
    "role": "USER",
    "emailVerified": true,
    "isActive": true,
    "createdAt": "2024-01-15T10:30:00.000Z",
    "updatedAt": "2024-06-16T09:00:00.000Z"
  },
  "message": "Profile updated successfully"
}
```

**Error Responses**:
- `400 Bad Request`: Validation error
- `401 Unauthorized`: Missing or invalid token
- `404 Not Found`: User not found

---

### 3. Change Password

**Endpoint**: `PUT /api/users/password`
**Authentication**: Required (JWT)
**Authorization**: User, Admin

**Description**: Changes the authenticated user's password after verifying the current password.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
Content-Type: application/json
```

**Request Body**:
```json
{
  "currentPassword": "OldPassword123!",
  "newPassword": "NewSecurePassword456!"
}
```

**Validation Rules**:
- `currentPassword` (required): Minimum 8 characters
- `newPassword` (required): Minimum 8 characters, must contain uppercase, lowercase, number, and special character

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "message": "Password updated successfully"
  }
}
```

**Error Responses**:
- `400 Bad Request`: Validation error or incorrect current password
- `401 Unauthorized`: Missing or invalid token
- `404 Not Found`: User not found

---

### 4. Get All User Addresses

**Endpoint**: `GET /api/users/addresses`
**Authentication**: Required (JWT)
**Authorization**: User, Admin

**Description**: Retrieves all addresses associated with the authenticated user.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
```

**Response** (200 OK):
```json
{
  "success": true,
  "data": [
    {
      "id": "clyyy123456",
      "userId": "clxxx123456",
      "fullName": "John Doe",
      "phoneNumber": "+923001234567",
      "addressLine1": "House 123, Street 45",
      "addressLine2": "Block C, DHA Phase 5",
      "city": "Lahore",
      "state": "Punjab",
      "postalCode": "54000",
      "country": "Pakistan",
      "isDefault": true,
      "createdAt": "2024-02-10T12:00:00.000Z",
      "updatedAt": "2024-02-10T12:00:00.000Z"
    },
    {
      "id": "clyyy789012",
      "userId": "clxxx123456",
      "fullName": "John Doe",
      "phoneNumber": "+923001234567",
      "addressLine1": "Office 456, Plaza Tower",
      "addressLine2": null,
      "city": "Karachi",
      "state": "Sindh",
      "postalCode": "75500",
      "country": "Pakistan",
      "isDefault": false,
      "createdAt": "2024-03-15T14:30:00.000Z",
      "updatedAt": "2024-03-15T14:30:00.000Z"
    }
  ]
}
```

**Error Responses**:
- `401 Unauthorized`: Missing or invalid token

---

### 5. Get Address by ID

**Endpoint**: `GET /api/users/addresses/:addressId`
**Authentication**: Required (JWT)
**Authorization**: User (own addresses only), Admin

**Description**: Retrieves a specific address by its ID. Users can only access their own addresses.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
```

**URL Parameters**:
- `addressId`: Address ID (cuid)

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "clyyy123456",
    "userId": "clxxx123456",
    "fullName": "John Doe",
    "phoneNumber": "+923001234567",
    "addressLine1": "House 123, Street 45",
    "addressLine2": "Block C, DHA Phase 5",
    "city": "Lahore",
    "state": "Punjab",
    "postalCode": "54000",
    "country": "Pakistan",
    "isDefault": true,
    "createdAt": "2024-02-10T12:00:00.000Z",
    "updatedAt": "2024-02-10T12:00:00.000Z"
  }
}
```

**Error Responses**:
- `401 Unauthorized`: Missing or invalid token
- `403 Forbidden`: User trying to access another user's address
- `404 Not Found`: Address not found

---

### 6. Create Address

**Endpoint**: `POST /api/users/addresses`
**Authentication**: Required (JWT)
**Authorization**: User, Admin

**Description**: Creates a new address for the authenticated user. If `isDefault` is true, all other addresses will be set to non-default.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
Content-Type: application/json
```

**Request Body**:
```json
{
  "fullName": "John Doe",
  "phoneNumber": "+923001234567",
  "addressLine1": "House 123, Street 45",
  "addressLine2": "Block C, DHA Phase 5",
  "city": "Lahore",
  "state": "Punjab",
  "postalCode": "54000",
  "country": "Pakistan",
  "isDefault": true
}
```

**Validation Rules**:
- `fullName` (required): Minimum 2 characters
- `phoneNumber` (required): Must match international phone number format
- `addressLine1` (required): Minimum 5 characters
- `addressLine2` (optional): String
- `city` (required): Minimum 2 characters
- `state` (required): Minimum 2 characters
- `postalCode` (required): Minimum 4 characters
- `country` (optional): Defaults to "Pakistan"
- `isDefault` (optional): Boolean, defaults to false

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "clyyy123456",
    "userId": "clxxx123456",
    "fullName": "John Doe",
    "phoneNumber": "+923001234567",
    "addressLine1": "House 123, Street 45",
    "addressLine2": "Block C, DHA Phase 5",
    "city": "Lahore",
    "state": "Punjab",
    "postalCode": "54000",
    "country": "Pakistan",
    "isDefault": true,
    "createdAt": "2024-06-16T10:00:00.000Z",
    "updatedAt": "2024-06-16T10:00:00.000Z"
  },
  "message": "Address created successfully"
}
```

**Error Responses**:
- `400 Bad Request`: Validation error
- `401 Unauthorized`: Missing or invalid token

---

### 7. Update Address

**Endpoint**: `PUT /api/users/addresses/:addressId`
**Authentication**: Required (JWT)
**Authorization**: User (own addresses only), Admin

**Description**: Updates an existing address. Users can only update their own addresses. If `isDefault` is set to true, all other addresses will be set to non-default.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
Content-Type: application/json
```

**URL Parameters**:
- `addressId`: Address ID (cuid)

**Request Body** (all fields optional):
```json
{
  "fullName": "John Smith",
  "phoneNumber": "+923009876543",
  "addressLine1": "House 789, Street 12",
  "addressLine2": "Block A",
  "city": "Islamabad",
  "state": "Capital",
  "postalCode": "44000",
  "country": "Pakistan",
  "isDefault": false
}
```

**Validation Rules**: Same as Create Address, but all fields are optional

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "id": "clyyy123456",
    "userId": "clxxx123456",
    "fullName": "John Smith",
    "phoneNumber": "+923009876543",
    "addressLine1": "House 789, Street 12",
    "addressLine2": "Block A",
    "city": "Islamabad",
    "state": "Capital",
    "postalCode": "44000",
    "country": "Pakistan",
    "isDefault": false,
    "createdAt": "2024-02-10T12:00:00.000Z",
    "updatedAt": "2024-06-16T10:30:00.000Z"
  },
  "message": "Address updated successfully"
}
```

**Error Responses**:
- `400 Bad Request`: Validation error
- `401 Unauthorized`: Missing or invalid token
- `403 Forbidden`: User trying to update another user's address
- `404 Not Found`: Address not found

---

### 8. Delete Address

**Endpoint**: `DELETE /api/users/addresses/:addressId`
**Authentication**: Required (JWT)
**Authorization**: User (own addresses only), Admin

**Description**: Deletes an address. Users can only delete their own addresses.

**Request Headers**:
```http
Authorization: Bearer <jwt_token>
```

**URL Parameters**:
- `addressId`: Address ID (cuid)

**Response** (200 OK):
```json
{
  "success": true,
  "data": {
    "message": "Address deleted successfully"
  }
}
```

**Error Responses**:
- `401 Unauthorized`: Missing or invalid token
- `403 Forbidden`: User trying to delete another user's address
- `404 Not Found`: Address not found

---

## Implementation Files

### Service Layer
**File**: `/src/services/user.service.ts`

Functions implemented:
- `getUserProfile(userId: string)` - Retrieves user profile with statistics
- `updateUserProfile(userId: string, data: UpdateProfileData)` - Updates user profile
- `updatePassword(userId: string, currentPassword: string, newPassword: string)` - Changes password
- `getUserAddresses(userId: string)` - Gets all user addresses
- `getAddressById(addressId: string, userId: string)` - Gets single address with authorization check
- `createAddress(userId: string, data: CreateAddressData)` - Creates new address
- `updateAddress(addressId: string, userId: string, data: UpdateAddressData)` - Updates address
- `deleteAddress(addressId: string, userId: string)` - Deletes address

### Controller Layer
**File**: `/src/controllers/user.controller.ts`

Controllers implemented:
- `getUserProfile` - Handles GET /profile
- `updateUserProfile` - Handles PUT /profile
- `updatePassword` - Handles PUT /password
- `getUserAddresses` - Handles GET /addresses
- `getAddressById` - Handles GET /addresses/:addressId
- `createAddress` - Handles POST /addresses
- `updateAddress` - Handles PUT /addresses/:addressId
- `deleteAddress` - Handles DELETE /addresses/:addressId

### Validation Layer
**File**: `/src/validators/user.validator.ts`

Schemas implemented:
- `updateProfileSchema` - Validates profile update requests
- `updatePasswordSchema` - Validates password change requests
- `createAddressSchema` - Validates address creation requests
- `updateAddressSchema` - Validates address update requests

### Routes
**File**: `/src/routes/user.routes.ts`

All routes are protected with the `authenticate` middleware and use appropriate validators.

---

## Test Cases

### Profile Management Tests

#### Test 1: Get User Profile - Success
```bash
curl -X GET http://localhost:3000/api/users/profile \
  -H "Authorization: Bearer <valid_token>"
```

**Expected**: 200 OK with user profile data

#### Test 2: Get User Profile - Unauthorized
```bash
curl -X GET http://localhost:3000/api/users/profile
```

**Expected**: 401 Unauthorized

#### Test 3: Update Profile - Success
```bash
curl -X PUT http://localhost:3000/api/users/profile \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "fullName": "Updated Name",
    "phoneNumber": "+923001234567"
  }'
```

**Expected**: 200 OK with updated profile

#### Test 4: Update Profile - Validation Error
```bash
curl -X PUT http://localhost:3000/api/users/profile \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "fullName": "A",
    "phoneNumber": "invalid"
  }'
```

**Expected**: 400 Bad Request with validation errors

#### Test 5: Change Password - Success
```bash
curl -X PUT http://localhost:3000/api/users/password \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "currentPassword": "OldPass123!",
    "newPassword": "NewPass456!"
  }'
```

**Expected**: 200 OK

#### Test 6: Change Password - Wrong Current Password
```bash
curl -X PUT http://localhost:3000/api/users/password \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "currentPassword": "WrongPassword",
    "newPassword": "NewPass456!"
  }'
```

**Expected**: 400 Bad Request

---

### Address Management Tests

#### Test 7: Get All Addresses - Success
```bash
curl -X GET http://localhost:3000/api/users/addresses \
  -H "Authorization: Bearer <valid_token>"
```

**Expected**: 200 OK with array of addresses

#### Test 8: Create Address - Success
```bash
curl -X POST http://localhost:3000/api/users/addresses \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "fullName": "John Doe",
    "phoneNumber": "+923001234567",
    "addressLine1": "House 123, Street 45",
    "addressLine2": "Block C",
    "city": "Lahore",
    "state": "Punjab",
    "postalCode": "54000",
    "isDefault": true
  }'
```

**Expected**: 200 OK with created address

#### Test 9: Create Address - Validation Error
```bash
curl -X POST http://localhost:3000/api/users/addresses \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "fullName": "A",
    "phoneNumber": "invalid"
  }'
```

**Expected**: 400 Bad Request with validation errors

#### Test 10: Get Address by ID - Success
```bash
curl -X GET http://localhost:3000/api/users/addresses/<address_id> \
  -H "Authorization: Bearer <valid_token>"
```

**Expected**: 200 OK with address details

#### Test 11: Get Address by ID - Forbidden
```bash
curl -X GET http://localhost:3000/api/users/addresses/<other_user_address_id> \
  -H "Authorization: Bearer <valid_token>"
```

**Expected**: 403 Forbidden

#### Test 12: Update Address - Success
```bash
curl -X PUT http://localhost:3000/api/users/addresses/<address_id> \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "city": "Islamabad",
    "state": "Capital"
  }'
```

**Expected**: 200 OK with updated address

#### Test 13: Update Address - Set as Default
```bash
curl -X PUT http://localhost:3000/api/users/addresses/<address_id> \
  -H "Authorization: Bearer <valid_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "isDefault": true
  }'
```

**Expected**: 200 OK, and other addresses should have `isDefault: false`

#### Test 14: Delete Address - Success
```bash
curl -X DELETE http://localhost:3000/api/users/addresses/<address_id> \
  -H "Authorization: Bearer <valid_token>"
```

**Expected**: 200 OK

#### Test 15: Delete Address - Forbidden
```bash
curl -X DELETE http://localhost:3000/api/users/addresses/<other_user_address_id> \
  -H "Authorization: Bearer <valid_token>"
```

**Expected**: 403 Forbidden

---

## Security Considerations

1. **Authentication Required**: All endpoints require JWT authentication
2. **Authorization**: Users can only access/modify their own data (except admins)
3. **Password Verification**: Current password must be provided to change password
4. **Password Hashing**: Passwords are hashed using bcrypt before storage
5. **Input Validation**: All inputs are validated using Zod schemas
6. **SQL Injection Protection**: Prisma ORM protects against SQL injection
7. **Default Address Logic**: When setting an address as default, all other addresses are automatically set to non-default

---

## Notes

1. **Phone Number Format**: Uses international E.164 format validation
2. **Default Address**: Only one address can be default at a time per user
3. **Cascade Delete**: When a user is deleted, all their addresses are automatically deleted
4. **Profile Statistics**: The profile endpoint includes order and review counts
5. **Country Default**: If not specified, country defaults to "Pakistan"

---

## Future Enhancements

1. Email verification system
2. Profile picture upload
3. Account deactivation feature
4. Two-factor authentication
5. Address validation with external APIs
6. Geolocation support for addresses
7. Address type classification (home, office, etc.)
8. Bulk address operations
