import { Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import * as Handlebars from 'handlebars';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { NotificationTemplate } from '@prisma/client';
import { DEFAULT_TEMPLATES } from './default-templates';

export interface RenderedTemplate {
  title: string;
  body: string;
}

@Injectable()
export class TemplateService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TemplateService.name);
  private readonly cache = new Map<string, NotificationTemplate>();

  constructor(private readonly prisma: PrismaService) {}

  /** Creates the templates missing in the database; existing ones are kept. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const res = await this.prisma.notificationTemplate.createMany({
        data: DEFAULT_TEMPLATES.map((t) => ({ ...t, variables: t.variables })),
        skipDuplicates: true,
      });
      if (res.count > 0) this.logger.log(`Created ${res.count} missing notification templates`);
    } catch (e) {
      this.logger.error(`Could not ensure notification templates: ${e}`);
    }
  }

  async render(
    templateKey: string,
    locale: 'es' | 'en',
    variables: Record<string, string>,
  ): Promise<RenderedTemplate> {
    const template = await this.getTemplate(templateKey);

    const titleSource = locale === 'es' ? template.titleEs : template.titleEn;
    const bodySource = locale === 'es' ? template.bodyEs : template.bodyEn;

    const titleCompiled = Handlebars.compile(titleSource);
    const bodyCompiled = Handlebars.compile(bodySource);

    return {
      title: titleCompiled(variables),
      body: bodyCompiled(variables),
    };
  }

  async getTemplate(key: string): Promise<NotificationTemplate> {
    const cached = this.cache.get(key);
    if (cached) return cached;

    const template = await this.prisma.notificationTemplate.findUnique({
      where: { key },
    });

    if (!template) {
      throw new NotFoundException(`Template not found: ${key}`);
    }

    this.cache.set(key, template);
    return template;
  }

  async getChannelDefaults(templateKey: string): Promise<string[]> {
    const template = await this.getTemplate(templateKey);
    return template.channelDefaults;
  }

  clearCache(): void {
    this.cache.clear();
  }
}
