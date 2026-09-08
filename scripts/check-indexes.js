import 'dotenv/config';
import DatabaseClient from '../src/config/database.js';

async function checkIndexes() {
  console.log('🔍 Checking indexes in NeonDB...\n');
  
  await DatabaseClient.connect();
  const prisma = DatabaseClient.getInstance();
  
  try {
    // Query to get all indexes on products table
    const indexes = await prisma.$queryRaw`
      SELECT 
        indexname as name,
        indexdef as definition
      FROM pg_indexes 
      WHERE tablename = 'products'
      ORDER BY indexname;
    `;
    
    console.log(`Found ${indexes.length} indexes on 'products' table:\n`);
    
    indexes.forEach((idx, i) => {
      console.log(`${i + 1}. ${idx.name}`);
    });
    
    console.log('\n---\n');
    
    // Check our custom indexes specifically
    const customIndexes = [
      'idx_products_slug',
      'idx_products_sku', 
      'idx_products_is_active',
      'idx_products_is_featured',
      'idx_products_price',
      'idx_products_rating'
    ];
    
    console.log('Checking for custom indexes:');
    customIndexes.forEach(idxName => {
      const exists = indexes.find(idx => idx.name === idxName);
      console.log(`  ${exists ? '✅' : '❌'} ${idxName}`);
    });
    
  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    await DatabaseClient.disconnect();
  }
}

checkIndexes();
