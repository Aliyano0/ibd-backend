import { v2 as cloudinary } from "cloudinary";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables
dotenv.config({ path: path.resolve(__dirname, "../.env") });

// Configure Cloudinary
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

console.log(`Cloud Name: ${process.env.CLOUDINARY_CLOUD_NAME ? "✓" : "✗"}`);
console.log(`API Key: ${process.env.CLOUDINARY_API_KEY ? "✓" : "✗"}`);
console.log(`API Secret: ${process.env.CLOUDINARY_API_SECRET ? "✓" : "✗"}`);

async function uploadCategoryImage() {
  try {
    console.log("Starting category section image upload...");

    const imagePath = path.resolve(
      __dirname,
      "../../ibd-frontend/public/homepage/btight-stationery-watercolour-around-blank-frame.jpg",
    );

    console.log(`Uploading: ${imagePath}`);

    const result = await cloudinary.uploader.upload(imagePath, {
      public_id: "category-section-optimized",
      folder: "ibd-frontend/homepage",
      resource_type: "image",
      overwrite: true,
      // Eager transformations for different sizes
      eager: [
        { width: 640, quality: "auto:good", fetch_format: "auto", crop: "limit" },
        { width: 1024, quality: "auto:good", fetch_format: "auto", crop: "limit" },
        { width: 1920, quality: "auto:good", fetch_format: "auto", crop: "limit" },
      ],
      eager_async: false,
    });

    console.log("\n✅ Upload successful!");
    console.log("\nImage Details:");
    console.log(`- Public ID: ${result.public_id}`);
    console.log(`- URL: ${result.secure_url}`);
    console.log(`- Original Size: ${(result.bytes / 1024 / 1024).toFixed(2)} MB`);
    console.log(`- Format: ${result.format}`);
    console.log(`- Dimensions: ${result.width}x${result.height}`);

    console.log("\n📦 Optimized Versions:");
    if (result.eager && result.eager.length > 0) {
      result.eager.forEach((eager, index) => {
        const sizes = ["Mobile (640w)", "Tablet (1024w)", "Desktop (1920w)"];
        console.log(`- ${sizes[index]}: ${eager.secure_url}`);
        console.log(`  Size: ${(eager.bytes / 1024).toFixed(2)} KB`);
      });
    }

    console.log("\n🔗 Use this URL in CategorySection.tsx:");
    const optimizedUrl = `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload/w_1920,q_auto:good,f_auto,c_limit/${result.public_id}.jpg`;
    console.log(optimizedUrl);

    return result;
  } catch (error) {
    console.error("❌ Upload failed:", error.message);
    if (error.http_code) {
      console.error(`HTTP Code: ${error.http_code}`);
    }
    throw error;
  }
}

// Run the upload
uploadCategoryImage()
  .then(() => {
    console.log("\n✨ Category image optimization complete!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Upload script failed:", error);
    process.exit(1);
  });
