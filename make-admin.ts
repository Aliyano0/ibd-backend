import "dotenv/config";
import { prisma } from "./src/config/database.js";

async function makeUserAdmin() {
  // Spec 053 §3: out-of-band role changes end old logins as well.
  const user = await prisma.user.update({
    where: { email: "reviewer1@example.com" },
    data: { role: "ADMIN", tokenVersion: { increment: 1 } },
  });
  await prisma.session.deleteMany({ where: { userId: user.id } });

  console.log("User updated to admin:", user.email, "Role:", user.role);
  await prisma.$disconnect();
}

makeUserAdmin();
