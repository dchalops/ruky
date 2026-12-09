import { PrismaClient } from '@prisma/client';
import { DEFAULT_TEMPLATES } from '../src/modules/templates/default-templates';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  // Seed notification templates
  const templates = DEFAULT_TEMPLATES;

  for (const t of templates) {
    await prisma.notificationTemplate.upsert({
      where: { key: t.key },
      update: { ...t, variables: JSON.stringify(t.variables) },
      create: { ...t, variables: JSON.stringify(t.variables) },
    });
  }

  console.log(`Seeded ${templates.length} notification templates`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
