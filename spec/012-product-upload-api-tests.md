# Product Upload API - Test Cases

## Test Case 1: Create Product (Admin Only)

**Endpoint:** `POST /api/v1/admin/products`

### Prerequisites
- Admin user authenticated
- Valid JWT token
- Category exists in database

### Test Data
```json
{
  "name": "Premium Hardcover Notebook A4",
  "slug": "premium-hardcover-notebook-a4",
  "description": "High-quality hardcover notebook with 200 pages of 70 GSM paper. Perfect for journaling and note-taking.",
  "sku": "NB-HC-A4-001",
  "categoryId": "replace_with_actual_category_id",
  "price": 599.99,
  "stockQuantity": 100,
  "lowStockThreshold": 10,
  "weight": 0.65,
  "dimensions": {
    "length": 29.7,
    "width": 21.0,
    "height": 2.0
  },
  "isFeatured": true,
  "isNewArrival": true,
  "locallyManufactured": true,
  "isActive": true
}
```

### Expected Result
- Status: `201 Created`
- Response includes product ID
- Product saved in database
- Timestamps auto-generated

### cURL Command
```bash
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d @product.json
```

---

## Test Case 2: Upload Product Images to Cloudinary

**Endpoint:** `POST /api/v1/admin/products/:id/images`

### Prerequisites
- Product exists in database
- Admin authenticated
- Images prepared (JPEG/PNG/WebP, < 5MB each)

### Test Steps
1. Prepare 2-3 test images
2. Create multipart/form-data request
3. Upload images with product ID

### cURL Command
```bash
# Replace PRODUCT_ID with actual product ID from Test Case 1
curl -X POST http://localhost:5000/api/v1/admin/products/PRODUCT_ID/images \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -F "images=@test-image-1.jpg" \
  -F "images=@test-image-2.jpg" \
  -F "images=@test-image-3.jpg" \
  -F "altText=Premium Notebook Product Images"
```

### Expected Result
- Status: `201 Created`
- All images uploaded to Cloudinary
- Cloudinary URLs returned
- Images saved in database with correct displayOrder
- Images optimized and resized to 1200x1200 max

### Validation Checks
- [ ] Images accessible via Cloudinary URL
- [ ] HTTPS URLs returned
- [ ] Images appear in correct order
- [ ] Database records created with productId reference

---

## Test Case 3: Get All Products (Public)

**Endpoint:** `GET /api/v1/products`

### Test Scenarios

#### Scenario A: Basic Pagination
```bash
curl http://localhost:5000/api/v1/products?page=1&limit=10
```

#### Scenario B: Search Products
```bash
curl http://localhost:5000/api/v1/products?search=notebook
```

#### Scenario C: Filter Featured Products
```bash
curl http://localhost:5000/api/v1/products?isFeatured=true
```

#### Scenario D: Price Range Filter
```bash
curl http://localhost:5000/api/v1/products?minPrice=100&maxPrice=1000
```

#### Scenario E: Sort by Price
```bash
curl http://localhost:5000/api/v1/products?sortBy=price&sortOrder=asc
```

### Expected Results
- Status: `200 OK`
- Products array returned
- Pagination metadata included
- Images included in response
- No authentication required

---

## Test Case 4: Get Product by ID

**Endpoint:** `GET /api/v1/products/:id`

### cURL Command
```bash
curl http://localhost:5000/api/v1/products/PRODUCT_ID
```

### Expected Result
- Status: `200 OK`
- Complete product details
- All images included
- Category information
- Specifications included
- Variants included (if any)

---

## Test Case 5: Update Product (Admin Only)

**Endpoint:** `PUT /api/v1/admin/products/:id`

### Test Data (Partial Update)
```json
{
  "price": 649.99,
  "stockQuantity": 150,
  "isFeatured": false,
  "description": "Updated description with more details about the premium quality."
}
```

### cURL Command
```bash
curl -X PUT http://localhost:5000/api/v1/admin/products/PRODUCT_ID \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "price": 649.99,
    "stockQuantity": 150,
    "isFeatured": false
  }'
```

### Expected Result
- Status: `200 OK`
- Only specified fields updated
- Other fields unchanged
- updatedAt timestamp updated

---

## Test Case 6: Update Inventory/Stock

**Endpoint:** `POST /api/v1/admin/products/inventory`

### Test Scenarios

#### Scenario A: Add Stock (ADDITION)
```json
{
  "productId": "PRODUCT_ID",
  "type": "ADDITION",
  "quantity": 50,
  "reason": "New stock arrived from supplier"
}
```

#### Scenario B: Deduct Stock (DEDUCTION)
```json
{
  "productId": "PRODUCT_ID",
  "type": "DEDUCTION",
  "quantity": 25,
  "reason": "Sold items from store inventory"
}
```

#### Scenario C: Adjust Stock (ADJUSTMENT)
```json
{
  "productId": "PRODUCT_ID",
  "type": "ADJUSTMENT",
  "quantity": 100,
  "reason": "Physical inventory count correction"
}
```

### cURL Command
```bash
curl -X POST http://localhost:5000/api/v1/admin/products/inventory \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "productId": "PRODUCT_ID",
    "type": "ADDITION",
    "quantity": 50,
    "reason": "Restocking"
  }'
```

### Expected Result
- Status: `201 Created`
- Inventory log created
- Product stock updated
- New stock quantity returned

---

## Test Case 7: Get Inventory Logs

**Endpoint:** `GET /api/v1/admin/products/:productId/inventory`

### cURL Command
```bash
curl http://localhost:5000/api/v1/admin/products/PRODUCT_ID/inventory \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

### Expected Result
- Status: `200 OK`
- Array of inventory logs (last 50)
- Sorted by createdAt (newest first)
- Includes type, quantity, reason, createdBy

---

## Test Case 8: Delete Product (Admin Only)

**Endpoint:** `DELETE /api/v1/admin/products/:id`

### cURL Command
```bash
curl -X DELETE http://localhost:5000/api/v1/admin/products/PRODUCT_ID \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

### Expected Result
- Status: `200 OK`
- Product deleted from database
- Associated images remain in Cloudinary (manual cleanup needed)
- Confirmation message returned

### Validation Checks
- [ ] Product no longer appears in listings
- [ ] GET request returns 404
- [ ] Associated records handled by cascade delete

---

## Error Test Cases

### Test Case 9: Unauthorized Access
```bash
# No token provided
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Content-Type: application/json" \
  -d '{...}'
```

**Expected:** `401 Unauthorized`

---

### Test Case 10: Non-Admin Access
```bash
# User with USER role (not ADMIN)
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Authorization: Bearer USER_ROLE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{...}'
```

**Expected:** `403 Forbidden`

---

### Test Case 11: Invalid File Type
```bash
curl -X POST http://localhost:5000/api/v1/admin/products/PRODUCT_ID/images \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -F "images=@document.pdf"
```

**Expected:** `400 Bad Request` - "Invalid file type"

---

### Test Case 12: File Size Exceeds Limit
```bash
# Upload file > 5MB
curl -X POST http://localhost:5000/api/v1/admin/products/PRODUCT_ID/images \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -F "images=@large-image-10mb.jpg"
```

**Expected:** `400 Bad Request` - "File size exceeds 5MB limit"

---

### Test Case 13: Too Many Files
```bash
# Upload more than 5 files
curl -X POST http://localhost:5000/api/v1/admin/products/PRODUCT_ID/images \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -F "images=@img1.jpg" \
  -F "images=@img2.jpg" \
  -F "images=@img3.jpg" \
  -F "images=@img4.jpg" \
  -F "images=@img5.jpg" \
  -F "images=@img6.jpg"
```

**Expected:** `400 Bad Request` - "Maximum 5 files allowed"

---

### Test Case 14: Duplicate SKU
```bash
# Create product with existing SKU
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Another Product",
    "slug": "another-product",
    "sku": "NB-HC-A4-001",
    "categoryId": "...",
    "price": 299.99
  }'
```

**Expected:** `409 Conflict` - "Product with this SKU already exists"

---

### Test Case 15: Invalid Product ID
```bash
curl http://localhost:5000/api/v1/products/invalid-id-format
```

**Expected:** `400 Bad Request` - "Invalid product ID"

---

### Test Case 16: Product Not Found
```bash
curl http://localhost:5000/api/v1/products/clx_nonexistent_id
```

**Expected:** `404 Not Found` - "Product not found"

---

### Test Case 17: Missing Required Fields
```bash
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Incomplete Product"
  }'
```

**Expected:** `400 Bad Request` - Validation errors listing missing fields

---

### Test Case 18: Negative Stock Quantity
```bash
curl -X POST http://localhost:5000/api/v1/admin/products/inventory \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "productId": "PRODUCT_ID",
    "type": "DEDUCTION",
    "quantity": 999999,
    "reason": "Testing negative stock"
  }'
```

**Expected:** `400 Bad Request` - "Stock quantity cannot be negative"

---

## Performance Test Cases

### Test Case 19: Bulk Image Upload
**Test:** Upload 5 images simultaneously
**Expected:** All images uploaded successfully within 10 seconds

### Test Case 20: Concurrent Requests
**Test:** 10 simultaneous product creation requests
**Expected:** All requests processed successfully without conflicts

### Test Case 21: Large Dataset Pagination
**Test:** Query products with 1000+ records
**Expected:** Response time < 200ms for paginated results

---

## Integration Test Workflow

### Complete Product Creation Flow
1. **Create Category** (if not exists)
2. **Create Product**
3. **Upload Images**
4. **Verify Product Retrieval**
5. **Update Stock**
6. **Update Product Details**
7. **Verify Changes**
8. **Delete Product**

### Example Script
```bash
#!/bin/bash

# Set variables
API_URL="http://localhost:5000/api/v1"
TOKEN="your_admin_jwt_token"

# 1. Create product
PRODUCT_RESPONSE=$(curl -s -X POST $API_URL/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Test Product",
    "slug": "test-product",
    "sku": "TEST-001",
    "categoryId": "your_category_id",
    "price": 299.99,
    "stockQuantity": 50
  }')

PRODUCT_ID=$(echo $PRODUCT_RESPONSE | jq -r '.data.id')
echo "Created product: $PRODUCT_ID"

# 2. Upload images
curl -X POST $API_URL/admin/products/$PRODUCT_ID/images \
  -H "Authorization: Bearer $TOKEN" \
  -F "images=@test1.jpg" \
  -F "images=@test2.jpg"

echo "Images uploaded"

# 3. Verify product
curl -s $API_URL/products/$PRODUCT_ID | jq '.'

# 4. Update stock
curl -X POST $API_URL/admin/products/inventory \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"productId\": \"$PRODUCT_ID\",
    \"type\": \"ADDITION\",
    \"quantity\": 25,
    \"reason\": \"Test restock\"
  }"

echo "Stock updated"

# 5. Clean up
curl -X DELETE $API_URL/admin/products/$PRODUCT_ID \
  -H "Authorization: Bearer $TOKEN"

echo "Product deleted"
```

---

## Postman Collection

Import this JSON into Postman for easy testing:

```json
{
  "info": {
    "name": "IBD Product Upload API",
    "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  },
  "item": [
    {
      "name": "Create Product",
      "request": {
        "method": "POST",
        "header": [
          {
            "key": "Authorization",
            "value": "Bearer {{admin_token}}"
          }
        ],
        "body": {
          "mode": "raw",
          "raw": "{\n  \"name\": \"Test Product\",\n  \"slug\": \"test-product\",\n  \"sku\": \"TEST-001\",\n  \"categoryId\": \"{{category_id}}\",\n  \"price\": 299.99,\n  \"stockQuantity\": 50\n}",
          "options": {
            "raw": {
              "language": "json"
            }
          }
        },
        "url": {
          "raw": "{{base_url}}/admin/products",
          "host": ["{{base_url}}"],
          "path": ["admin", "products"]
        }
      }
    },
    {
      "name": "Upload Images",
      "request": {
        "method": "POST",
        "header": [
          {
            "key": "Authorization",
            "value": "Bearer {{admin_token}}"
          }
        ],
        "body": {
          "mode": "formdata",
          "formdata": [
            {
              "key": "images",
              "type": "file",
              "src": []
            }
          ]
        },
        "url": {
          "raw": "{{base_url}}/admin/products/{{product_id}}/images",
          "host": ["{{base_url}}"],
          "path": ["admin", "products", "{{product_id}}", "images"]
        }
      }
    }
  ],
  "variable": [
    {
      "key": "base_url",
      "value": "http://localhost:5000/api/v1"
    },
    {
      "key": "admin_token",
      "value": ""
    },
    {
      "key": "category_id",
      "value": ""
    },
    {
      "key": "product_id",
      "value": ""
    }
  ]
}
```

---

## Test Checklist

### Before Testing
- [ ] Environment variables configured (.env file)
- [ ] Database running and migrated
- [ ] Server running on port 5000
- [ ] Admin user created
- [ ] Category created
- [ ] Test images prepared (< 5MB, JPEG/PNG/WebP)

### During Testing
- [ ] All CRUD operations work
- [ ] Image upload successful
- [ ] Images appear in Cloudinary
- [ ] Authentication/Authorization enforced
- [ ] Validation working correctly
- [ ] Error handling appropriate
- [ ] Response times acceptable

### After Testing
- [ ] Test data cleaned up
- [ ] Cloudinary images reviewed
- [ ] Logs checked for errors
- [ ] Database integrity verified
