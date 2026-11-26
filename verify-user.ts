import "dotenv/config";
import { prisma } from "./src/config/database.js";

async function verifyUser() {
  const user = await prisma.user.update({
    where: { email: "reviewer1@example.com" },
    data: { emailVerified: true },
  });
  console.log("User verified:", user.email);
  await prisma.$disconnect();
}

verifyUser();
