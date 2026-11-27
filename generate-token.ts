import "dotenv/config";
import { prisma } from "./src/config/database.js";
import jwt from "jsonwebtoken";

async function generateToken() {
  const admin = await prisma.user.findUnique({
    where: { email: "admin@ibd.com" },
  });

  if (!admin) {
    console.error("Admin user not found");
    process.exit(1);
  }

  const token = jwt.sign(
    {
      userId: admin.id,
      email: admin.email,
      role: admin.role,
    },
    process.env.JWT_SECRET || "your-secret-key",
    { expiresIn: "14d" },
  );

  console.log("Admin User ID:", admin.id);
  console.log("Admin Email:", admin.email);
  console.log("Admin Role:", admin.role);
  console.log("\nAccess Token:");
  console.log(token);

  await prisma.$disconnect();
}

generateToken();
