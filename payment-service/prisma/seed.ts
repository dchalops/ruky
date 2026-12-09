import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // Seed default fee configs
  const feeConfigs = [
    {
      platformPct: 0.2,
      driverPct: 0.8,
      validFrom: new Date(),
    },
  ];

  for (const fc of feeConfigs) {
    const existing = await prisma.feeConfig.findFirst({
      where: {
        categoryId: null,
        routeId: null,
        validTo: null,
      },
    });

    if (!existing) {
      await prisma.feeConfig.create({ data: fc });
    }
  }

  console.log('Seeded default fee configs');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
