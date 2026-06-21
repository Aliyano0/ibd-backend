# Product Upload Feature - Admin CRUD Operations with Cloudinary

**Feature:** Admin Product Management with Image Upload
**Version:** 1.0
**Date:** June 2026
**Status:** Implemented

---

## Overview

This feature enables administrators to perform complete CRUD (Create, Read, Update, Delete) operations on products, including uploading product images to Cloudinary. The implementation follows secure practices with JWT authentication, role-based access control, and proper validation.

---

## Architecture

### Components

1. **Cloudinary Service** (`src/config/cloudinary.ts`)
   - Configures Cloudinary SDK with credentials
   - Manages secure connection to Cloudinary CDN

2. **Upload Service** (`src/services/upload.service.ts`)
   - Handles image uploads to Cloudinary
   - Validates file types and sizes
   - Optimizes images automatically
   - Manages image deletion from Cloudinary

3. **Upload Middleware** (`src/middleware/upload.middleware.ts`)
   - Multer configuration for multipart/form-data
   - Memory storage for file buffering
   - File type and size validation (5MB max, 5 files max)

4. **Product Service** (`src/services/product.service.ts`)
   - Business logic for product CRUD operations
   - Database operations via Prisma ORM
   - Validation and error handling

5. **Product Controller** (`src/controllers/product.controller.ts`)
   - HTTP request/response handling
   - Integration with upload service
   - Cloudinary upload endpoints

6. **Routes** (`src/routes/admin.routes.ts`, `src/routes/product.routes.ts`)
   - Admin-protected endpoints
   - Authentication and authorization middleware
   - Request validation

---

## Security Features

- **Authentication Required:** All admin endpoints require valid JWT token
- **Role-Based Access Control:** Only users with ADMIN role can access
- **File Type Validation:** Only JPEG, PNG, and WebP images allowed
- **File Size Limits:** Maximum 5MB per file, 5 files per request
- **Secure Storage:** Images stored in Cloudinary with HTTPS URLs
- **Input Validation:** Zod schemas validate all request data

---

## API Endpoints

### 1. Create Product

**Endpoint:** `POST /api/v1/admin/products`
**Authentication:** Required (Admin only)
**Content-Type:** `application/json`

**Request Body:**
```json
{
  "name": "Premium Notebook A4",
  "slug": "premium-notebook-a4",
  "description": "High-quality notebook with 200 pages",
  "sku": "NB-A4-001",
  "categoryId": "clx1234567890",
  "price": 499.99,
  "stockQuantity": 100,
  "lowStockThreshold": 10,
  "weight": 0.5,
  "dimensions": {
    "length": 29.7,
    "width": 21.0,
    "height": 1.5
  },
  "isFeatured": true,
  "isNewArrival": true,
  "locallyManufactured": true,
  "isActive": true
}
```

**Response:** `201 Created`
```json
{
  "success": true,
  "message": "Product created successfully",
  "data": {
    "id": "clx9876543210",
    "name": "Premium Notebook A4",
    "slug": "premium-notebook-a4",
    "price": "499.99",
    "stockQuantity": 100,
    "createdAt": "2026-06-19T10:30:00.000Z",
    "category": {
      "id": "clx1234567890",
      "name": "Notebooks",
      "slug": "notebooks"
    }
  }
}
```

---

### 2. Upload Product Images

**Endpoint:** `POST /api/v1/admin/products/:id/images`
**Authentication:** Required (Admin only)
**Content-Type:** `multipart/form-data`

**Request Parameters:**
- `id` (path): Product ID

**Form Data:**
- `images` (file[]): 1-5 image files (JPEG, PNG, WebP)
- `altText` (string, optional): Alt text for images

**Example using cURL:**
```bash
curl -X POST \
  http://localhost:5000/api/v1/admin/products/clx9876543210/images \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -F "images=@product1.jpg" \
  -F "images=@product2.jpg" \
  -F "altText=Premium Notebook"
```

**Example using JavaScript (fetch):**
```javascript
const formData = new FormData();
formData.append('images', file1);
formData.append('images', file2);
formData.append('altText', 'Premium Notebook');

const response = await fetch(
  'http://localhost:5000/api/v1/admin/products/clx9876543210/images',
  {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`
    },
    body: formData
  }
);
```

**Response:** `201 Created`
```json
{
  "success": true,
  "message": "Product images uploaded successfully",
  "data": [
    {
      "id": "clx1111111111",
      "productId": "clx9876543210",
      "url": "https://res.cloudinary.com/yourcloud/image/upload/v1234567890/ibd/products/abc123.jpg",
      "altText": "Premium Notebook",
      "displayOrder": 0,
      "createdAt": "2026-06-19T10:35:00.000Z"
    },
    {
      "id": "clx2222222222",
      "productId": "clx9876543210",
      "url": "https://res.cloudinary.com/yourcloud/image/upload/v1234567891/ibd/products/def456.jpg",
      "altText": "Premium Notebook",
      "displayOrder": 1,
      "createdAt": "2026-06-19T10:35:01.000Z"
    }
  ]
}
```

---

### 3. Update Product

**Endpoint:** `PUT /api/v1/admin/products/:id`
**Authentication:** Required (Admin only)
**Content-Type:** `application/json`

**Request Parameters:**
- `id` (path): Product ID

**Request Body (all fields optional):**
```json
{
  "name": "Premium Notebook A4 - Updated",
  "price": 549.99,
  "stockQuantity": 150,
  "isFeatured": false
}
```

**Response:** `200 OK`
```json
{
  "success": true,
  "message": "Product updated successfully",
  "data": {
    "id": "clx9876543210",
    "name": "Premium Notebook A4 - Updated",
    "price": "549.99",
    "stockQuantity": 150,
    "isFeatured": false,
    "updatedAt": "2026-06-19T11:00:00.000Z"
  }
}
```

---

### 4. Get All Products (Public)

**Endpoint:** `GET /api/v1/products`
**Authentication:** Not required
**Query Parameters:**
- `page` (number, default: 1)
- `limit` (number, default: 10)
- `search` (string): Search in name, description, SKU
- `categoryId` (string): Filter by category
- `minPrice` (number): Minimum price filter
- `maxPrice` (number): Maximum price filter
- `isFeatured` (boolean): Filter featured products
- `isNewArrival` (boolean): Filter new arrivals
- `locallyManufactured` (boolean): Filter locally made products
- `inStock` (boolean): Filter in-stock products
- `sortBy` (string): Sort field (name, price, createdAt, averageRating)
- `sortOrder` (string): asc or desc

**Example:**
```
GET /api/v1/products?page=1&limit=20&isFeatured=true&sortBy=price&sortOrder=asc
```

**Response:** `200 OK`
```json
{
  "success": true,
  "data": {
    "products": [
      {
        "id": "clx9876543210",
        "name": "Premium Notebook A4",
        "slug": "premium-notebook-a4",
        "price": "549.99",
        "stockQuantity": 150,
        "isFeatured": true,
        "category": {
          "id": "clx1234567890",
          "name": "Notebooks",
          "slug": "notebooks"
        },
        "images": [
          {
            "url": "https://res.cloudinary.com/yourcloud/image/upload/v1234567890/ibd/products/abc123.jpg",
            "altText": "Premium Notebook",
            "displayOrder": 0
          }
        ],
        "_count": {
          "variants": 0,
          "reviews": 5
        }
      }
    ],
    "pagination": {
      "total": 45,
      "page": 1,
      "limit": 20,
      "totalPages": 3
    }
  }
}
```

---

### 5. Get Product by ID

**Endpoint:** `GET /api/v1/products/:id`
**Authentication:** Not required

**Response:** `200 OK`
```json
{
  "success": true,
  "data": {
    "id": "clx9876543210",
    "name": "Premium Notebook A4",
    "slug": "premium-notebook-a4",
    "description": "High-quality notebook with 200 pages",
    "sku": "NB-A4-001",
    "price": "549.99",
    "stockQuantity": 150,
    "category": {
      "id": "clx1234567890",
      "name": "Notebooks",
      "slug": "notebooks"
    },
    "images": [
      {
        "id": "clx1111111111",
        "url": "https://res.cloudinary.com/yourcloud/image/upload/v1234567890/ibd/products/abc123.jpg",
        "altText": "Premium Notebook",
        "displayOrder": 0
      }
    ],
    "specifications": [
      {
        "key": "Paper Quality",
        "value": "70 GSM"
      }
    ],
    "variants": [],
    "_count": {
      "reviews": 5
    }
  }
}
```

---

### 6. Delete Product

**Endpoint:** `DELETE /api/v1/admin/products/:id`
**Authentication:** Required (Admin only)

**Request Parameters:**
- `id` (path): Product ID

**Response:** `200 OK`
```json
{
  "success": true,
  "data": {
    "message": "Product deleted successfully"
  }
}
```

---

### 7. Update Inventory/Stock

**Endpoint:** `POST /api/v1/admin/products/inventory`
**Authentication:** Required (Admin only)
**Content-Type:** `application/json`

**Request Body:**
```json
{
  "productId": "clx9876543210",
  "type": "ADDITION",
  "quantity": 50,
  "reason": "New stock arrived from supplier"
}
```

**Types:**
- `ADDITION`: Add to current stock
- `DEDUCTION`: Subtract from current stock
- `ADJUSTMENT`: Set stock to exact quantity

**Response:** `201 Created`
```json
{
  "success": true,
  "message": "Inventory log added successfully",
  "data": {
    "log": {
      "id": "clx3333333333",
      "productId": "clx9876543210",
      "type": "ADDITION",
      "quantity": 50,
      "reason": "New stock arrived from supplier",
      "createdBy": "clx_admin_id",
      "createdAt": "2026-06-19T12:00:00.000Z"
    },
    "newStockQuantity": 200
  }
}
```

---

## Environment Variables

Add these to your `.env` file:

```env
# Cloudinary Configuration
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
```

---

## Image Upload Specifications

### Accepted File Types
- JPEG (.jpg, .jpeg)
- PNG (.png)
- WebP (.webp)

### File Size Limits
- Maximum per file: 5MB
- Maximum files per request: 5

### Image Processing
Cloudinary automatically:
- Resizes images to max 1200x1200px (preserves aspect ratio)
- Optimizes quality
- Converts to optimal format (WebP when supported)
- Generates secure HTTPS URLs

### Image Storage Structure
```
cloudinary://
  └── ibd/
      └── products/
          ├── {public_id_1}.jpg
          ├── {public_id_2}.jpg
          └── ...
```

---

## Error Handling

### Common Errors

**400 Bad Request**
```json
{
  "success": false,
  "message": "Invalid file type. Only JPEG, PNG, and WebP are allowed"
}
```

**401 Unauthorized**
```json
{
  "success": false,
  "message": "No token provided"
}
```

**403 Forbidden**
```json
{
  "success": false,
  "message": "Admin access required"
}
```

**404 Not Found**
```json
{
  "success": false,
  "message": "Product not found"
}
```

**409 Conflict**
```json
{
  "success": false,
  "message": "Product with this SKU already exists"
}
```

**413 Payload Too Large**
```json
{
  "success": false,
  "message": "File size exceeds 5MB limit"
}
```

---

## Testing Guide

### 1. Setup

1. Ensure Cloudinary credentials are in `.env`
2. Run migrations: `npm run prisma:migrate`
3. Start server: `npm run dev`

### 2. Test Product Creation

```bash
# Get admin token first (via login)
export TOKEN="your_admin_jwt_token"

# Create a product
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Test Notebook",
    "slug": "test-notebook",
    "sku": "TEST-001",
    "categoryId": "your_category_id",
    "price": 299.99,
    "stockQuantity": 50
  }'
```

### 3. Test Image Upload

```bash
# Upload images to the created product
curl -X POST http://localhost:5000/api/v1/admin/products/PRODUCT_ID/images \
  -H "Authorization: Bearer $TOKEN" \
  -F "images=@test-image1.jpg" \
  -F "images=@test-image2.jpg"
```

### 4. Test Product Retrieval

```bash
# Get all products (public endpoint)
curl http://localhost:5000/api/v1/products

# Get specific product
curl http://localhost:5000/api/v1/products/PRODUCT_ID
```

### 5. Test Product Update

```bash
# Update product
curl -X PUT http://localhost:5000/api/v1/admin/products/PRODUCT_ID \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "price": 349.99,
    "stockQuantity": 75
  }'
```

### 6. Test Stock Update

```bash
# Add inventory
curl -X POST http://localhost:5000/api/v1/admin/products/inventory \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "productId": "PRODUCT_ID",
    "type": "ADDITION",
    "quantity": 25,
    "reason": "Restocking"
  }'
```

### 7. Test Product Deletion

```bash
# Delete product
curl -X DELETE http://localhost:5000/api/v1/admin/products/PRODUCT_ID \
  -H "Authorization: Bearer $TOKEN"
```

---

## Integration with Frontend

### Example React Component

```typescript
import { useState } from 'react';

const ProductUpload = () => {
  const [files, setFiles] = useState<FileList | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleUpload = async (productId: string) => {
    if (!files) return;

    setUploading(true);
    const formData = new FormData();

    Array.from(files).forEach(file => {
      formData.append('images', file);
    });

    try {
      const response = await fetch(
        `${API_URL}/admin/products/${productId}/images`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`
          },
          body: formData
        }
      );

      if (response.ok) {
        const data = await response.json();
        console.log('Upload successful:', data);
      }
    } catch (error) {
      console.error('Upload failed:', error);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <input
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => setFiles(e.target.files)}
      />
      <button onClick={() => handleUpload('product_id')} disabled={uploading}>
        {uploading ? 'Uploading...' : 'Upload Images'}
      </button>
    </div>
  );
};
```

---

## Best Practices

1. **Always validate images on frontend** before upload to improve UX
2. **Show upload progress** for better user experience
3. **Handle errors gracefully** with user-friendly messages
4. **Compress images** on frontend before upload when possible
5. **Use optimistic UI updates** for better perceived performance
6. **Cache product images** in CDN for faster loading
7. **Implement retry logic** for failed uploads
8. **Show image previews** before and after upload

---

## Security Considerations

1. **Authentication:** All admin endpoints verify JWT token
2. **Authorization:** Role-based access control ensures only admins can upload
3. **File Validation:** Server-side validation prevents malicious uploads
4. **Size Limits:** Prevents DoS attacks via large file uploads
5. **HTTPS Only:** Cloudinary URLs use HTTPS for secure delivery
6. **Input Sanitization:** Zod schemas validate and sanitize all inputs
7. **Rate Limiting:** Apply rate limits to prevent abuse (configured in middleware)

---

## Troubleshooting

### Images not uploading

1. Check Cloudinary credentials in `.env`
2. Verify file size < 5MB
3. Ensure file type is JPEG, PNG, or WebP
4. Check network connectivity
5. Review server logs for detailed errors

### Images not displaying

1. Verify Cloudinary URL is accessible
2. Check CORS configuration
3. Ensure image was successfully saved to database
4. Validate product ID is correct

### Authentication errors

1. Verify JWT token is valid and not expired
2. Ensure user has ADMIN role
3. Check Authorization header format: `Bearer <token>`

---

## Future Enhancements

- [ ] Bulk image upload for multiple products
- [ ] Image editing capabilities (crop, rotate, filters)
- [ ] Video upload support
- [ ] Image compression before upload
- [ ] Image gallery reordering via drag-and-drop
- [ ] Automatic alt text generation using AI
- [ ] Image variants (thumbnails, different sizes)
- [ ] CDN cache invalidation on update/delete

---

## Changelog

### Version 1.0 (June 2026)
- Initial implementation
- Cloudinary integration
- Product CRUD operations
- Multi-image upload support
- Admin authentication and authorization
- Input validation with Zod
- Comprehensive error handling

---

## Support

For issues or questions, please refer to:
- PRD: `/ibd-backend/PRD.md`
- API Documentation: `/ibd-backend/docs/API.md`
- GitHub Issues: Create an issue with detailed description
