import { PrismaClient, UserRole, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const passwordHash = await bcrypt.hash('Adm1n@Ruky2026!', 12);

  await prisma.user.upsert({
    where: { id: 'a0000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'a0000000-0000-4000-8000-000000000001',
      phone: '+593990000001',
      email: 'admin@ruky.com',
      firstName: 'Admin',
      lastName: 'Ruky',
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      language: 'es',
      passwordHash,
    },
  });

  await prisma.user.upsert({
    where: { id: 'a0000000-0000-4000-8000-000000000002' },
    update: {},
    create: {
      id: 'a0000000-0000-4000-8000-000000000002',
      phone: '+593990000002',
      email: 'soporte@ruky.com',
      firstName: 'Soporte',
      lastName: 'Ruky',
      role: UserRole.SUPPORT,
      status: UserStatus.ACTIVE,
      language: 'es',
      passwordHash,
    },
  });

  await prisma.user.upsert({
    where: { id: 'c0000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'c0000000-0000-4000-8000-000000000001',
      phone: '+593991111111',
      email: 'cliente.test@ruky.com',
      firstName: 'María',
      lastName: 'García',
      role: UserRole.CLIENT,
      status: UserStatus.ACTIVE,
      language: 'es',
    },
  });

  await prisma.user.upsert({
    where: { id: 'd0000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'd0000000-0000-4000-8000-000000000001',
      phone: '+593992222222',
      email: 'conductor.test@ruky.com',
      firstName: 'Juan',
      lastName: 'Pérez',
      role: UserRole.DRIVER,
      status: UserStatus.ACTIVE,
      language: 'es',
    },
  });

  console.log('Seed completed successfully');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
