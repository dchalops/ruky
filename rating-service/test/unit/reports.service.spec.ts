import { ReportsService } from '../../src/modules/reports/reports.service';

describe('ReportsService.listReports', () => {
  const findMany = jest.fn();
  const count = jest.fn();
  const prisma = {
    report: { findMany, count },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const config = { get: jest.fn().mockReturnValue('') };
  const service = new ReportsService(prisma as any, {} as any, {} as any, {} as any, config as any);

  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([{ id: 'r1' }]);
    count.mockReset().mockResolvedValue(21);
  });

  it('filters by reported user and statuses, newest first, paginated', async () => {
    const res = await service.listReports({ reportedUserId: 'u1', status: ['OPEN', 'CLOSED'], page: 2, limit: 10 });

    expect(findMany).toHaveBeenCalledWith({
      where: { reportedUserId: 'u1', status: { in: ['OPEN', 'CLOSED'] } },
      orderBy: { createdAt: 'desc' },
      skip: 10,
      take: 10,
    });
    expect(count).toHaveBeenCalledWith({ where: { reportedUserId: 'u1', status: { in: ['OPEN', 'CLOSED'] } } });
    expect(res).toEqual({ data: [{ id: 'r1' }], total: 21, page: 2, limit: 10, totalPages: 3 });
  });

  it('defaults to page 1, limit 20 and no filters', async () => {
    await service.listReports({});
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {}, skip: 0, take: 20 }));
  });
});
