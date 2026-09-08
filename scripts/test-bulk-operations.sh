#!/bin/bash

# Bulk Operations API Test Script
# This script tests all the bulk operation endpoints

BASE_URL="http://localhost:5000/api/v1"
ADMIN_TOKEN="YOUR_ADMIN_JWT_TOKEN_HERE"

echo "================================================"
echo "Bulk Operations API Test Script"
echo "================================================"
echo ""
echo "⚠️  Prerequisites:"
echo "1. Server must be running (npm run dev)"
echo "2. Update ADMIN_TOKEN variable with valid admin JWT"
echo "3. Update test IDs (PRODUCT_ID, CATEGORY_ID) as needed"
echo ""

# Test product and category IDs (update these with real IDs from your database)
PRODUCT_ID="replace-with-real-product-id"
PARENT_CATEGORY_ID="replace-with-real-category-id"

# ============================================
# TEST 1: Bulk Create Variants
# ============================================
echo "================================================"
echo "TEST 1: Bulk Create Variants"
echo "================================================"

curl -X POST "${BASE_URL}/variants/bulk-create" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"productId\": \"${PRODUCT_ID}\",
    \"variants\": [
      {
        \"name\": \"Small - Red\",
        \"sku\": \"TEST-BULK-S-RED\",
        \"price\": 1000,
        \"stockQuantity\": 50,
        \"attributes\": {
          \"size\": \"Small\",
          \"color\": \"Red\"
        },
        \"isActive\": true,
        \"isDefault\": true
      },
      {
        \"name\": \"Medium - Blue\",
        \"sku\": \"TEST-BULK-M-BLUE\",
        \"price\": 1500,
        \"stockQuantity\": 30,
        \"attributes\": {
          \"size\": \"Medium\",
          \"color\": \"Blue\"
        },
        \"isActive\": true
      },
      {
        \"name\": \"Large - Green\",
        \"sku\": \"TEST-BULK-L-GREEN\",
        \"price\": 2000,
        \"stockQuantity\": 20,
        \"attributes\": {
          \"size\": \"Large\",
          \"color\": \"Green\"
        },
        \"isActive\": true
      }
    ]
  }" | jq '.'

echo ""
echo "✓ Save variant IDs from response for next tests"
echo ""
read -p "Press enter to continue..."

# ============================================
# TEST 2: Bulk Update Variants
# ============================================
echo "================================================"
echo "TEST 2: Bulk Update Variants"
echo "================================================"

VARIANT_ID_1="replace-with-variant-id-1"
VARIANT_ID_2="replace-with-variant-id-2"

curl -X PUT "${BASE_URL}/variants/bulk-update" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"updates\": [
      {
        \"variantId\": \"${VARIANT_ID_1}\",
        \"data\": {
          \"price\": 1200,
          \"stockQuantity\": 60
        }
      },
      {
        \"variantId\": \"${VARIANT_ID_2}\",
        \"data\": {
          \"name\": \"Medium - Blue (Updated)\",
          \"isActive\": false
        }
      }
    ]
  }" | jq '.'

echo ""
read -p "Press enter to continue..."

# ============================================
# TEST 3: Get Category Tree View
# ============================================
echo "================================================"
echo "TEST 3: Get Category Tree View"
echo "================================================"

curl -X GET "${BASE_URL}/categories/tree-view" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" | jq '.'

echo ""
read -p "Press enter to continue..."

# ============================================
# TEST 4: Bulk Create Categories
# ============================================
echo "================================================"
echo "TEST 4: Bulk Create Categories"
echo "================================================"

TIMESTAMP=$(date +%s)

curl -X POST "${BASE_URL}/categories/bulk-create" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"categories\": [
      {
        \"name\": \"Test Category 1 - ${TIMESTAMP}\",
        \"slug\": \"test-category-1-${TIMESTAMP}\",
        \"description\": \"Test category created via bulk API\",
        \"displayOrder\": 100,
        \"isActive\": true
      },
      {
        \"name\": \"Test Category 2 - ${TIMESTAMP}\",
        \"slug\": \"test-category-2-${TIMESTAMP}\",
        \"description\": \"Second test category\",
        \"displayOrder\": 101,
        \"isActive\": true
      }
    ]
  }" | jq '.'

echo ""
echo "✓ Save category IDs from response for cleanup"
echo ""
read -p "Press enter to continue..."

# ============================================
# TEST 5: Reorder Categories
# ============================================
echo "================================================"
echo "TEST 5: Reorder Categories"
echo "================================================"

CATEGORY_ID_1="replace-with-category-id-1"
CATEGORY_ID_2="replace-with-category-id-2"

curl -X PUT "${BASE_URL}/categories/reorder" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"order\": [
      {
        \"id\": \"${CATEGORY_ID_1}\",
        \"displayOrder\": 50
      },
      {
        \"id\": \"${CATEGORY_ID_2}\",
        \"displayOrder\": 25
      }
    ]
  }" | jq '.'

echo ""
read -p "Press enter to continue..."

# ============================================
# TEST 6: Bulk Delete Variants
# ============================================
echo "================================================"
echo "TEST 6: Bulk Delete Variants"
echo "================================================"

VARIANT_ID_1="replace-with-variant-id-to-delete-1"
VARIANT_ID_2="replace-with-variant-id-to-delete-2"

curl -X DELETE "${BASE_URL}/variants/bulk-delete" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"variantIds\": [
      \"${VARIANT_ID_1}\",
      \"${VARIANT_ID_2}\"
    ]
  }" | jq '.'

echo ""
read -p "Press enter to continue..."

# ============================================
# TEST 7: Bulk Delete Categories
# ============================================
echo "================================================"
echo "TEST 7: Bulk Delete Categories (Cleanup)"
echo "================================================"

CATEGORY_ID_1="replace-with-category-id-to-delete-1"
CATEGORY_ID_2="replace-with-category-id-to-delete-2"

curl -X DELETE "${BASE_URL}/categories/bulk-delete" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"categoryIds\": [
      \"${CATEGORY_ID_1}\",
      \"${CATEGORY_ID_2}\"
    ]
  }" | jq '.'

echo ""
echo "================================================"
echo "All tests completed!"
echo "================================================"
