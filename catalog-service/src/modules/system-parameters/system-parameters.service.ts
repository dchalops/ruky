import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { parseDigits, parseHours } from '../pico-placa/pico-placa.policy';

/** Text parameters with a format: throws Error(message) when invalid. */
const FORMAT_CHECKS: Record<string, (v: string) => void> = {
  PICO_PLACA_ENABLED: (v) => {
    if (!['true', 'false'].includes(v.toLowerCase())) throw new Error('Usa true o false');
  },
  PICO_PLACA_HOURS: (v) => void parseHours(v),
  DRIVER_REQUIRED_DOCUMENTS: (v) => {
    const valid = ['LICENSE', 'ID_CARD', 'VEHICLE_REGISTRATION', 'INSURANCE', 'CRIMINAL_RECORD', 'PHOTO'];
    const list = v.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    const bad = list.filter((t) => !valid.includes(t));
    if (!list.length || bad.length) throw new Error(`Usa tipos separados por coma: ${valid.join(', ')}`);
  },
  DRIVER_BILLING_MODE_DEFAULT: (v) => {
    if (!['SUBSCRIPTION', 'COMMISSION'].includes(v.toUpperCase())) throw new Error('Usa SUBSCRIPTION o COMMISSION');
  },
  PICO_PLACA_DIGITS: (v) => void parseDigits(v),
};

/** Integer parameters other services read: allowed range. */
const INTEGER_LIMITS: Record<string, { min: number; max: number }> = {
  DISPATCH_SEARCH_WINDOW_MINUTES: { min: 1, max: 30 },
  // Minutes the driver waits: route passengers at departure (booking-service)
  // and the passenger at a private ride's pickup (dispatch-service).
  ROUTE_WAIT_MINUTES: { min: 1, max: 30 },
  PRIVATE_RIDE_WAIT_MINUTES: { min: 1, max: 30 },
  MAX_STOPS_PER_ROUTE: { min: 2, max: 200 },
  STOP_PROXIMITY_METERS: { min: 10, max: 5000 },
  MAX_SCHEDULE_EXCEPTIONS_PER_DAY: { min: 0, max: 100 },
  // Wallet ("saldo a favor"), read by payment-service
  CANCEL_CREDIT_MIN_HOURS: { min: 0, max: 168 },
  WALLET_CREDIT_VALID_DAYS: { min: 1, max: 365 },
};

/** Money parameters (USD, up to 2 decimals): allowed range. */
const MONEY_LIMITS: Record<string, { min: number; max: number }> = {
  // Referrals ("Referir a un amigo"), read by payment-service; 0 = no reward
  REFERRAL_REWARD_REFERRER: { min: 0, max: 50 },
  REFERRAL_REWARD_REFERRED: { min: 0, max: 50 },
  // Commission debt a COMMISSION driver may carry before being blocked (user-service)
  DRIVER_MAX_COMMISSION_DEBT: { min: 0, max: 1000 },
};

@Injectable()
export class SystemParametersService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    return this.prisma.systemParameter.findMany({ orderBy: { key: 'asc' } });
  }

  async getByKey(key: string) {
    const param = await this.prisma.systemParameter.findUnique({ where: { key } });
    if (!param) {
      throw new HttpException(
        { type: 'PARAMETER_NOT_FOUND', title: 'Parámetro no encontrado', status: 404, detail: `El parámetro '${key}' no existe en el sistema`, instance: `/api/v1/admin/system-parameters/${key}` },
        HttpStatus.NOT_FOUND,
      );
    }
    return param;
  }

  async upsert(key: string, data: { value: string; description?: string }) {
    const value = String(data?.value ?? '').trim();
    if (value === '') {
      throw new HttpException(
        { type: 'INVALID_PARAMETER_VALUE', title: 'Valor inválido', status: 400, detail: 'El valor no puede estar vacío', instance: `/api/v1/admin/system-parameters/${key}` },
        HttpStatus.BAD_REQUEST,
      );
    }
    const limits = INTEGER_LIMITS[key];
    if (limits) {
      const n = Number(value);
      if (!Number.isInteger(n) || n < limits.min || n > limits.max) {
        throw new HttpException(
          { type: 'INVALID_PARAMETER_VALUE', title: 'Valor inválido', status: 400, detail: `${key} debe ser un número entero entre ${limits.min} y ${limits.max}`, instance: `/api/v1/admin/system-parameters/${key}` },
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const format = FORMAT_CHECKS[key];
    if (format) {
      try {
        format(value);
      } catch (e) {
        throw new HttpException(
          { type: 'INVALID_PARAMETER_VALUE', title: 'Valor inválido', status: 400, detail: `${key}: ${(e as Error).message}`, instance: `/api/v1/admin/system-parameters/${key}` },
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const money = MONEY_LIMITS[key];
    if (money) {
      const n = Number(value.replace(',', '.'));
      if (!/^\d+([.,]\d{1,2})?$/.test(value) || n < money.min || n > money.max) {
        throw new HttpException(
          { type: 'INVALID_PARAMETER_VALUE', title: 'Valor inválido', status: 400, detail: `${key} debe ser un monto entre ${money.min} y ${money.max} (hasta 2 decimales)`, instance: `/api/v1/admin/system-parameters/${key}` },
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    data = { ...data, value };
    return this.prisma.systemParameter.upsert({
      where: { key },
      create: { key, value: data.value, description: data.description },
      update: { value: data.value, ...(data.description !== undefined ? { description: data.description } : {}) },
    });
  }
}
