import "dotenv/config";
import { prisma } from "./src/config/database.js";

async function makeUserAdmin() {
  const user = await prisma.user.update({
    where: { email: "reviewer1@example.com" },
    data: { role: "ADMIN" },
  });

  console.log("User updated to admin:", user.email, "Role:", user.role);
  await prisma.$disconnect();
}

makeUserAdmin();
