import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  // Spec 053 §3: a role change made outside the admin API must end old logins too.
  const user = await prisma.user.update({
    where: { email: "testadmin@gmail.com" },
    data: { role: "ADMIN", tokenVersion: { increment: 1 } },
  });
  await prisma.session.deleteMany({ where: { userId: user.id } });

  console.log("✅ User updated successfully:");
  console.log("   Email:", user.email);
  console.log("   Role:", user.role);
}

main()
  .catch((e) => {
    console.error("❌ Error:", e.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
