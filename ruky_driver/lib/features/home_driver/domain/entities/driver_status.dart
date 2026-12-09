class DriverOnlineStatus {
  const DriverOnlineStatus({
    required this.isOnline,
    this.earningsToday = 0.0,
    this.tripsToday = 0,
  });

  final bool isOnline;
  final double earningsToday;
  final int tripsToday;

  factory DriverOnlineStatus.fromJson(Map<String, dynamic> json) {
    return DriverOnlineStatus(
      isOnline: json['isOnline'] as bool? ?? false,
      earningsToday: (json['earningsToday'] as num?)?.toDouble() ?? 0.0,
      tripsToday: json['tripsToday'] as int? ?? 0,
    );
  }
}
