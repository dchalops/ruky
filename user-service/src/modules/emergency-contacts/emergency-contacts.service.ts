import { Injectable } from '@nestjs/common';
import { EmergencyContact } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../common/errors';
import { EmergencyContactsRepository } from './emergency-contacts.repository';
import { CreateEmergencyContactDto, UpdateEmergencyContactDto } from './dto/emergency-contact.dto';

export const MAX_EMERGENCY_CONTACTS = 5;

/** Normalises a phone number: strips spaces, dashes, dots and parentheses. */
export function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-().]/g, '');
}

@Injectable()
export class EmergencyContactsService {
  constructor(private readonly repo: EmergencyContactsRepository) {}

  static toDto(c: EmergencyContact) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      relationship: c.relationship ?? '',
      isPrimary: c.isPrimary,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  async list(userId: string) {
    const rows = await this.repo.list(userId);
    return { data: rows.map(EmergencyContactsService.toDto) };
  }

  static validPhone(raw: string): string {
    const phone = normalizePhone(raw);
    if (!/^\+?\d{7,15}$/.test(phone)) {
      throw badRequest('INVALID_PHONE', 'El teléfono debe tener entre 7 y 15 dígitos (formato E.164 recomendado)');
    }
    return phone;
  }

  async create(userId: string, dto: CreateEmergencyContactDto) {
    const phone = EmergencyContactsService.validPhone(dto.phone);
    const count = await this.repo.count(userId);
    if (count >= MAX_EMERGENCY_CONTACTS) {
      throw conflict(
        'EMERGENCY_CONTACTS_LIMIT',
        `Máximo ${MAX_EMERGENCY_CONTACTS} contactos de emergencia`,
      );
    }
    const contact = await this.repo.create(userId, {
      name: dto.name.trim(),
      phone,
      relationship: dto.relationship?.trim() || null,
      // The first contact is always primary.
      isPrimary: count === 0 ? true : !!dto.isPrimary,
    });
    return EmergencyContactsService.toDto(contact);
  }

  async update(userId: string, id: string, dto: UpdateEmergencyContactDto) {
    const contact = await this.repo.findOwned(userId, id);
    if (!contact) {
      throw notFound('CONTACT_NOT_FOUND', 'Contacto de emergencia no encontrado');
    }
    const data: { name?: string; phone?: string; relationship?: string | null; isPrimary?: boolean } = {};
    if (dto.name !== undefined) {
      if (!dto.name.trim()) throw badRequest('INVALID_NAME', 'El nombre es obligatorio');
      data.name = dto.name.trim();
    }
    if (dto.phone !== undefined) data.phone = EmergencyContactsService.validPhone(dto.phone);
    if (dto.relationship !== undefined) data.relationship = dto.relationship.trim() || null;
    // Primary can be handed to another contact, not removed: one always stays primary.
    if (dto.isPrimary === true) data.isPrimary = true;
    return EmergencyContactsService.toDto(await this.repo.update(contact, data));
  }

  async remove(userId: string, id: string): Promise<void> {
    const contact = await this.repo.findOwned(userId, id);
    if (!contact) {
      throw notFound('CONTACT_NOT_FOUND', 'Contacto de emergencia no encontrado');
    }
    await this.repo.delete(contact);
  }
}
