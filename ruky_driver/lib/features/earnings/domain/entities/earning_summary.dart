class EarningSummary {
  const EarningSummary({
    required this.totalEarnings,
    required this.totalTrips,
    required this.totalTips,
    required this.periodStart,
    required this.periodEnd,
    required this.dailyBreakdown,
    this.availableBalance = 0,
    this.pendingBalance = 0,
    this.currency = 'USD',
    this.cashCollected = 0,
    this.commission = 0,
    this.minPayout = 5,
    this.commissionDebt = 0,
  });

  /// Cash the driver kept in the period (it is the platform's money minus
  /// the driver's share: it lowers the withdrawable balance).
  final double cashCollected;

  /// Platform commission of the period's trips.
  final double commission;

  /// Commission owed to Ruky for rides paid in cash / transfer to the driver.
  final double commissionDebt;

  /// Minimum payout request.
  final double minPayout;

  final double totalEarnings;
  final int totalTrips;
  final double totalTips;
  final DateTime periodStart;
  final DateTime periodEnd;
  final List<DailyEarning> dailyBreakdown;

  /// Withdrawable now (earnings older than the hold period, minus payouts).
  final double availableBalance;

  /// Earned but still in the hold period.
  final double pendingBalance;
  final String currency;

  factory EarningSummary.fromJson(Map<String, dynamic> json) {
    final balance = json['balance'] as Map<String, dynamic>?;
    return EarningSummary(
      totalEarnings: (json['totalEarnings'] as num).toDouble(),
      totalTrips: (json['totalTrips'] as num).toInt(),
      totalTips: (json['totalTips'] as num?)?.toDouble() ?? 0.0,
      periodStart: DateTime.parse(json['periodStart'] as String),
      periodEnd: DateTime.parse(json['periodEnd'] as String),
      dailyBreakdown: (json['dailyBreakdown'] as List<dynamic>?)
              ?.map((d) => DailyEarning.fromJson(d as Map<String, dynamic>))
              .toList() ??
          [],
      availableBalance: (balance?['available'] as num?)?.toDouble() ?? 0.0,
      pendingBalance: (balance?['pending'] as num?)?.toDouble() ?? 0.0,
      currency: json['currency'] as String? ?? 'USD',
      cashCollected: (json['totalCashCollected'] as num?)?.toDouble() ?? 0.0,
      commission: (json['totalCommission'] as num?)?.toDouble() ?? 0.0,
      commissionDebt: (json['commissionDebt'] as num?)?.toDouble() ?? 0.0,
      minPayout: (balance?['minPayout'] as num?)?.toDouble() ?? 5.0,
    );
  }
}

class DailyEarning {
  const DailyEarning({
    required this.date,
    required this.earnings,
    required this.trips,
    required this.tips,
  });

  final DateTime date;
  final double earnings;
  final int trips;
  final double tips;

  factory DailyEarning.fromJson(Map<String, dynamic> json) {
    return DailyEarning(
      date: DateTime.parse(json['date'] as String),
      earnings: (json['earnings'] as num).toDouble(),
      trips: (json['trips'] as num).toInt(),
      tips: (json['tips'] as num?)?.toDouble() ?? 0.0,
    );
  }
}

class Payout {
  const Payout({
    required this.id,
    required this.amount,
    required this.status,
    required this.requestedAt,
    this.processedAt,
    this.bankAccount,
  });

  final String id;
  final double amount;
  final String status; // REQUESTED, PROCESSING, COMPLETED, REJECTED
  final DateTime requestedAt;
  final DateTime? processedAt;
  final String? bankAccount;

  factory Payout.fromJson(Map<String, dynamic> json) {
    return Payout(
      id: json['id'] as String,
      amount: (json['amount'] as num).toDouble(),
      status: json['status'] as String,
      requestedAt: DateTime.parse(json['requestedAt'] as String),
      processedAt: json['processedAt'] != null
          ? DateTime.parse(json['processedAt'] as String)
          : null,
      bankAccount: json['bankAccount'] as String?,
    );
  }
}
