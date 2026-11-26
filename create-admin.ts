import "dotenv/config";
import { prisma } from "./src/config/database.js";
import bcrypt from "bcryptjs";

async function createAdmin() {
  const hashedPassword = await bcrypt.hash("AdminPass123!", 12);

  const admin = await prisma.user.create({
    data: {
      email: "admin@ibd.com",
      password: hashedPassword,
      fullName: "Admin User",
      role: "ADMIN",
      emailVerified: true,
    },
  });

  console.log("Admin user created:", admin.email);
  await prisma.$disconnect();
}

createAdmin();
