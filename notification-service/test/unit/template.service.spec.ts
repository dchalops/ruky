import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TemplateService } from '../../src/modules/templates/template.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';

describe('TemplateService', () => {
  let service: TemplateService;
  let prisma: { notificationTemplate: Record<string, jest.Mock> };

  const mockTemplate = {
    key: 'match.assigned',
    channelDefaults: ['PUSH', 'IN_APP'],
    titleEs: 'Taxi asignado',
    titleEn: 'Taxi assigned',
    bodyEs: 'Tu taxi: {{vehicle_plate}}, {{driver_name}}, llega en {{eta}} min',
    bodyEn: 'Your taxi: {{vehicle_plate}}, {{driver_name}}, arrives in {{eta}} min',
    variables: '["vehicle_plate","driver_name","eta"]',
    criticality: 'HIGH',
    active: true,
  };

  beforeEach(async () => {
    prisma = {
      notificationTemplate: {
        findUnique: jest.fn().mockResolvedValue(mockTemplate),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<TemplateService>(TemplateService);
  });

  afterEach(() => {
    service.clearCache();
  });

  describe('render', () => {
    it('should render Spanish template with variables', async () => {
      const result = await service.render('match.assigned', 'es', {
        vehicle_plate: 'ABC123',
        driver_name: 'Juan',
        eta: '5',
      });

      expect(result.title).toBe('Taxi asignado');
      expect(result.body).toBe('Tu taxi: ABC123, Juan, llega en 5 min');
    });

    it('should render English template with variables', async () => {
      const result = await service.render('match.assigned', 'en', {
        vehicle_plate: 'ABC123',
        driver_name: 'Juan',
        eta: '5',
      });

      expect(result.title).toBe('Taxi assigned');
      expect(result.body).toBe('Your taxi: ABC123, Juan, arrives in 5 min');
    });

    it('should throw NotFoundException for missing template', async () => {
      prisma.notificationTemplate.findUnique.mockResolvedValue(null);
      service.clearCache();

      await expect(
        service.render('nonexistent', 'es', {}),
      ).rejects.toThrow(NotFoundException);
    });

    it('should cache templates after first fetch', async () => {
      await service.render('match.assigned', 'es', {});
      await service.render('match.assigned', 'en', {});

      expect(prisma.notificationTemplate.findUnique).toHaveBeenCalledTimes(1);
    });
  });

  describe('getChannelDefaults', () => {
    it('should return channel defaults from template', async () => {
      const channels = await service.getChannelDefaults('match.assigned');
      expect(channels).toEqual(['PUSH', 'IN_APP']);
    });
  });
});
