import { prisma } from "../src/config/database.js";

const makeAdmin = async (email: string) => {
  try {
    // Spec 053 §3: out-of-band role changes end old logins as well.
    const user = await prisma.user.update({
      where: { email },
      data: { role: "ADMIN", tokenVersion: { increment: 1 } },
    });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    console.log(`✓ User ${user.email} is now an ADMIN`);
  } catch (error) {
    console.error("Error:", error);
  } finally {
    await prisma.$disconnect();
  }
};

const email = process.argv[2];
if (!email) {
  console.error("Usage: tsx scripts/make-admin.ts <email>");
  process.exit(1);
}

makeAdmin(email);
