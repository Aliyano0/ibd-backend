import 'dotenv/config';
import { prisma } from './src/config/database.js';

async function unlockAdmin() {
  const admin = await prisma.user.update({
    where: { email: 'admin@ibd.com' },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  console.log('Admin account unlocked:', admin.email);
  await prisma.$disconnect();
}

unlockAdmin();
