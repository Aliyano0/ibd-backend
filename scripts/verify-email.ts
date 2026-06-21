import { prisma } from '../src/config/database.js';

const verifyEmail = async (email: string) => {
  try {
    const user = await prisma.user.update({
      where: { email },
      data: { emailVerified: true },
    });
    console.log(`✓ Email verified for ${user.email}`);
  } catch (error) {
    console.error('Error:', error);
  } finally {
    await prisma.$disconnect();
  }
};

const email = process.argv[2];
if (!email) {
  console.error('Usage: tsx scripts/verify-email.ts <email>');
  process.exit(1);
}

verifyEmail(email);
